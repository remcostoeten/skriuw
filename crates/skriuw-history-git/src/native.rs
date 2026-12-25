use git2::{Commit, Repository};
use thiserror::Error;

mod integrity;
mod materializer;
mod reader;

pub use integrity::{
    GitHistoryIntegrityError, HistoryIntegrityIssue, HistoryIntegrityReport, HistoryMetadataField,
};
pub use materializer::GitHistoryMaterializer;
pub use reader::GitHistoryReader;

const HISTORY_REF: &str = "refs/heads/history";

#[derive(Debug, Error)]
pub enum GitHistoryError {
    #[error("history repository I/O failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("history repository failed: {0}")]
    Git(#[from] git2::Error),
    #[error("history materializer lock is poisoned")]
    Poisoned,
    #[error("invalid history {0}")]
    InvalidIdentifier(&'static str),
    #[error("history timestamp cannot be negative")]
    InvalidTimestamp,
    #[error("history revision must be positive")]
    InvalidRevision,
    #[error("history repository has no worktree")]
    MissingWorktree,
    #[error("history pack could not be verified")]
    PackVerification,
}

fn history_commit(repository: &Repository) -> Result<Option<Commit<'_>>, GitHistoryError> {
    match repository.find_reference(HISTORY_REF) {
        Ok(reference) => Ok(Some(reference.peel_to_commit()?)),
        Err(error) if error.code() == git2::ErrorCode::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use std::{fs, sync::Arc};

    use git2::{Oid, Repository, Signature, Time};
    use serde_json::json;
    use skriuw_domain::{NodePlacement, WorkspaceOperation, WorkspaceOperationEnvelope};
    use skriuw_history::rebuild_history_cache;
    use skriuw_history::{HistoryReader, HistoryWorkResult, HistoryWorker};
    use skriuw_sqlite::{HISTORY_COALESCE_WINDOW_MS, SqliteWorkspace};
    use skriuw_storage::{
        HistoryCache, HistoryProvenance, PendingHistoryRevision, WorkspaceStorage,
    };
    use tempfile::tempdir;

    use super::{
        GitHistoryError, GitHistoryIntegrityError, GitHistoryMaterializer, GitHistoryReader,
        HISTORY_REF, HistoryIntegrityIssue, HistoryMetadataField,
    };

    #[test]
    fn creates_repository_commit_and_stable_note_path() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let result = materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("materialize history");

        let repository = Repository::open(directory.path()).expect("open repository");
        let commit = repository
            .find_reference(HISTORY_REF)
            .expect("history reference")
            .peel_to_commit()
            .expect("history commit");

        assert_eq!(commit.id().to_string(), result.version_id);
        assert_eq!(result.summary, "Created note");
        assert_eq!((result.additions, result.deletions), (1, 0));
        assert_eq!(
            std::fs::read_to_string(directory.path().join("notes/note-1.md"))
                .expect("note projection"),
            "# First"
        );
        assert!(commit.message().expect("commit message").contains("item-1"));
    }

    #[test]
    fn retry_returns_existing_commit() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let item = item("item-1", 1, "# First");

        let first = materializer
            .materialize_revision(&item)
            .expect("first materialization");
        let retry = materializer
            .materialize_revision(&item)
            .expect("retry materialization");
        let repository = Repository::open(directory.path()).expect("open repository");
        let count = repository
            .revwalk()
            .and_then(|mut walk| {
                walk.push_ref(HISTORY_REF)?;
                Ok(walk.count())
            })
            .expect("commit count");

        assert_eq!(retry.version_id, first.version_id);
        assert_eq!(count, 1);
    }

    #[test]
    fn appends_revisions_in_order() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let first = materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("first materialization");
        let second = materializer
            .materialize_revision(&item("item-2", 2, "# Second"))
            .expect("second materialization");
        let repository = Repository::open(directory.path()).expect("open repository");
        let commit = repository
            .find_commit(second.version_id.parse().expect("commit id"))
            .expect("second commit");

        assert_eq!(commit.parent_count(), 1);
        assert_eq!(
            commit.parent_id(0).expect("parent id").to_string(),
            first.version_id
        );
        assert_eq!(second.summary, "Saved revision 2");
        assert_eq!((second.additions, second.deletions), (1, 1));
    }

    #[test]
    fn records_the_word_count_of_each_revision() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");

        let first = materializer
            .materialize_revision(&item("item-1", 1, "# Notes\n\nOne two three"))
            .expect("first materialization");
        let second = materializer
            .materialize_revision(&item("item-2", 2, "# Notes\n\nOne two"))
            .expect("second materialization");

        assert_eq!(first.word_count, Some(4));
        assert_eq!(second.word_count, Some(3));

        let headers = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .list_headers()
            .expect("list headers");
        assert_eq!(
            headers
                .iter()
                .map(|header| header.word_count)
                .collect::<Vec<_>>(),
            vec![Some(3), Some(4)],
        );
    }

    #[test]
    fn reads_no_word_count_from_commits_written_before_it_was_recorded() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("materialize history");

        let repository = Repository::open(directory.path()).expect("open repository");
        let commit = repository
            .find_reference(HISTORY_REF)
            .expect("history reference")
            .peel_to_commit()
            .expect("history commit");
        let legacy = commit
            .message()
            .expect("commit message")
            .lines()
            .filter(|line| !line.starts_with("Skriuw-Word-Count:"))
            .collect::<Vec<_>>()
            .join("\n");
        commit
            .amend(Some(HISTORY_REF), None, None, None, Some(&legacy), None)
            .expect("amend commit");

        let headers = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .list_headers()
            .expect("list headers");
        assert_eq!(headers.len(), 1);
        assert_eq!(headers[0].word_count, None);
    }

    #[test]
    fn rejects_unsafe_note_identifier() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let mut item = item("item-1", 1, "# First");
        item.note_id = "../escape".into();

        let error = materializer
            .materialize_revision(&item)
            .expect_err("unsafe identifier");

        assert!(matches!(
            error,
            GitHistoryError::InvalidIdentifier("note id")
        ));
    }

    #[test]
    fn processes_sqlite_outbox_into_git_and_history_cache() {
        let directory = tempdir().expect("temporary directory");
        let storage = Arc::new(SqliteWorkspace::open_in_memory().expect("open database"));
        storage
            .apply_operations(&[WorkspaceOperationEnvelope::v1(
                WorkspaceOperation::CreateNote {
                    id: "note-1".into(),
                    title: "History".into(),
                    placement: NodePlacement::last(None),
                    document_json: json!({"type": "doc", "content": []}),
                    markdown: "# History".into(),
                    at: 1_000,
                },
            )])
            .expect("create note");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let worker = HistoryWorker::new("worker-1", Arc::clone(&storage), materializer)
            .expect("create worker");

        let result = worker
            .process_next(HISTORY_COALESCE_WINDOW_MS + 2_000, 30_000)
            .expect("process history");
        let snapshot = storage.bootstrap().expect("bootstrap");

        assert!(matches!(result, HistoryWorkResult::Materialized { .. }));
        assert_eq!(snapshot.history_headers.len(), 1);
        assert_eq!(snapshot.history_headers[0].summary, "Created note");
        assert_eq!(snapshot.history_headers[0].additions, Some(1));
        assert_eq!(snapshot.history_headers[0].deletions, Some(0));
        assert_eq!(snapshot.history_headers[0].additions, Some(1));
        assert_eq!(snapshot.history_headers[0].deletions, Some(0));
        assert_eq!(
            std::fs::read_to_string(directory.path().join("notes/note-1.md"))
                .expect("note projection"),
            "# History"
        );
    }

    #[test]
    fn lists_headers_and_reads_historical_markdown() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let first = materializer
            .materialize_revision(&PendingHistoryRevision {
                created_at: 1_234,
                ..item("item-1", 1, "# First")
            })
            .expect("first materialization");
        materializer
            .materialize_revision(&PendingHistoryRevision {
                created_at: 2_345,
                ..item("item-2", 2, "# Second")
            })
            .expect("second materialization");

        let headers = materializer.list_history_headers().expect("list history");
        let version = materializer
            .read_history_version("note-1", &first.version_id)
            .expect("read first version");

        assert_eq!(headers.len(), 2);
        assert_eq!(headers[0].created_at, 2_345);
        assert_eq!(headers[1].created_at, 1_234);
        assert_eq!(
            (headers[0].additions, headers[0].deletions),
            (Some(1), Some(1))
        );
        assert_eq!(
            (headers[0].additions, headers[0].deletions),
            (Some(1), Some(1))
        );
        assert_eq!(
            (headers[1].additions, headers[1].deletions),
            (Some(1), Some(0))
        );
        assert_eq!(version.revision, 1);
        assert_eq!(version.markdown, "# First");
    }

    #[test]
    fn rebuilds_sqlite_history_cache_from_git() {
        let directory = tempdir().expect("temporary directory");
        let storage = Arc::new(SqliteWorkspace::open_in_memory().expect("open database"));
        storage
            .apply_operations(&[WorkspaceOperationEnvelope::v1(
                WorkspaceOperation::CreateNote {
                    id: "note-1".into(),
                    title: "History".into(),
                    placement: NodePlacement::last(None),
                    document_json: json!({"type": "doc", "content": []}),
                    markdown: "# History".into(),
                    at: 1_000,
                },
            )])
            .expect("create note");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let worker = HistoryWorker::new("worker-1", Arc::clone(&storage), materializer)
            .expect("create worker");
        worker
            .process_next(HISTORY_COALESCE_WINDOW_MS + 2_000, 30_000)
            .expect("process history");
        storage
            .replace_history_headers(&[])
            .expect("clear history cache");
        assert!(
            storage
                .bootstrap()
                .expect("empty bootstrap")
                .history_headers
                .is_empty()
        );
        let reader = GitHistoryMaterializer::open(directory.path()).expect("open history reader");

        let rebuilt = rebuild_history_cache(&reader, storage.as_ref()).expect("rebuild cache");
        let snapshot = storage.bootstrap().expect("rebuilt bootstrap");

        assert_eq!(rebuilt, 1);
        assert_eq!(snapshot.history_headers.len(), 1);
        assert_eq!(snapshot.history_headers[0].summary, "Created note");
    }

    #[test]
    fn verifies_healthy_empty_and_multi_note_repositories() {
        let empty_directory = tempdir().expect("temporary directory");
        Repository::init(empty_directory.path()).expect("initialize empty repository");
        let empty_reader = GitHistoryReader::open(empty_directory.path()).expect("open reader");
        let empty_report = empty_reader.integrity_check().expect("check empty history");

        assert!(empty_report.healthy());
        assert_eq!(empty_report.commit_count, 0);
        assert_eq!(empty_report.note_count, 0);

        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("first note");
        materializer
            .materialize_revision(&PendingHistoryRevision {
                id: "item-2".into(),
                note_id: "note-2".into(),
                revision: 1,
                markdown: "# Second".into(),
                created_at: 2_000,
                attempts: 1,
                provenance: HistoryProvenance::Local,
            })
            .expect("second note");
        let report = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .integrity_check()
            .expect("check history");

        assert!(report.healthy());
        assert_eq!(report.commit_count, 2);
        assert_eq!(report.note_count, 2);
    }

    #[test]
    fn rejects_missing_non_repository_and_bare_paths_without_creation() {
        let directory = tempdir().expect("temporary directory");
        let missing = directory.path().join("missing-history");
        let error = GitHistoryReader::open(&missing).expect_err("missing repository");
        assert_eq!(error, GitHistoryIntegrityError::MissingRepository);
        assert!(!missing.exists());

        let non_repository = directory.path().join("not-a-repository");
        fs::create_dir(&non_repository).expect("create ordinary directory");
        fs::write(non_repository.join("sentinel"), b"unchanged").expect("write sentinel");
        let error = GitHistoryReader::open(&non_repository).expect_err("non repository");
        assert_eq!(error, GitHistoryIntegrityError::NotRepository);
        assert_eq!(
            fs::read(non_repository.join("sentinel")).expect("read sentinel"),
            b"unchanged"
        );
        assert!(!non_repository.join(".git").exists());

        let bare = directory.path().join("bare.git");
        Repository::init_bare(&bare).expect("initialize bare repository");
        let before = directory_entries(&bare);
        let error = GitHistoryReader::open(&bare).expect_err("bare repository");
        assert_eq!(error, GitHistoryIntegrityError::BareRepository);
        assert_eq!(directory_entries(&bare), before);
    }

    #[test]
    fn rejects_merge_history() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let first = materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("first commit");
        let second = materializer
            .materialize_revision(&item("item-2", 2, "# Second"))
            .expect("second commit");
        let repository = Repository::open(directory.path()).expect("open repository");
        let side = raw_commit(
            &repository,
            valid_message("item-side", "note-2", 1, 2_500),
            RawContent::Blob("note-2", b"# Side"),
            &[oid(&first.version_id)],
            None,
        );
        raw_commit(
            &repository,
            valid_message("item-merge", "note-3", 1, 3_000),
            RawContent::Blob("note-3", b"# Merge"),
            &[oid(&second.version_id), side],
            Some(HISTORY_REF),
        );

        let report = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .integrity_check()
            .expect("check history");

        assert!(report.issues.contains(&HistoryIntegrityIssue::MergeCommit));
    }

    #[test]
    fn rejects_invalid_metadata_and_duplicate_identities() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let first = materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("first commit");
        let repository = Repository::open(directory.path()).expect("open repository");
        let duplicate = raw_commit(
            &repository,
            valid_message("item-1", "note-1", 1, 2_000),
            RawContent::Blob("note-1", b"# Duplicate"),
            &[oid(&first.version_id)],
            Some(HISTORY_REF),
        );
        raw_commit(
            &repository,
            "Saved note\n\nSkriuw-Outbox: invalid/path".into(),
            RawContent::Blob("note-1", b"# Invalid"),
            &[duplicate],
            Some(HISTORY_REF),
        );

        let report = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .integrity_check()
            .expect("check history");

        assert!(
            report
                .issues
                .contains(&HistoryIntegrityIssue::DuplicateOutbox)
        );
        assert!(
            report
                .issues
                .contains(&HistoryIntegrityIssue::DuplicateNoteRevision)
        );
        for field in [
            HistoryMetadataField::Outbox,
            HistoryMetadataField::Note,
            HistoryMetadataField::Revision,
            HistoryMetadataField::CreatedAt,
        ] {
            assert!(
                report
                    .issues
                    .contains(&HistoryIntegrityIssue::InvalidMetadata(field))
            );
        }
    }

    #[test]
    fn rejects_missing_non_blob_and_non_utf8_note_content() {
        let cases = [
            (
                RawContent::Missing,
                HistoryIntegrityIssue::MissingNoteContent,
            ),
            (
                RawContent::Tree("note-1"),
                HistoryIntegrityIssue::NonBlobNoteContent,
            ),
            (
                RawContent::Blob("note-1", &[0xff, 0xfe]),
                HistoryIntegrityIssue::InvalidMarkdownUtf8,
            ),
        ];

        for (content, expected) in cases {
            let directory = tempdir().expect("temporary directory");
            let repository = Repository::init(directory.path()).expect("initialize repository");
            raw_commit(
                &repository,
                valid_message("item-1", "note-1", 1, 1_000),
                content,
                &[],
                Some(HISTORY_REF),
            );
            let report = GitHistoryReader::open(directory.path())
                .expect("open reader")
                .integrity_check()
                .expect("check history");
            assert!(report.issues.contains(&expected));
        }
    }

    #[test]
    fn rebuilds_empty_cache_and_preserves_old_cache_after_corrupt_git() {
        let storage = SqliteWorkspace::open_in_memory().expect("open database");
        storage
            .apply_operations(&[WorkspaceOperationEnvelope::v1(
                WorkspaceOperation::CreateNote {
                    id: "note-1".into(),
                    title: "History".into(),
                    placement: NodePlacement::last(None),
                    document_json: json!({"type": "doc", "content": []}),
                    markdown: "# History".into(),
                    at: 1_000,
                },
            )])
            .expect("create note");
        storage
            .replace_history_headers(&[skriuw_domain::HistoryHeader {
                note_id: "note-1".into(),
                version_id: "version-old".into(),
                created_at: 1,
                summary: "Old".into(),
                additions: None,
                deletions: None,
                word_count: None,
            }])
            .expect("seed cache");

        let empty_directory = tempdir().expect("temporary directory");
        Repository::init(empty_directory.path()).expect("initialize empty repository");
        let empty_reader = GitHistoryReader::open(empty_directory.path()).expect("open reader");
        assert_eq!(
            rebuild_history_cache(&empty_reader, &storage).expect("empty rebuild"),
            0
        );
        assert!(
            storage
                .bootstrap()
                .expect("empty cache")
                .history_headers
                .is_empty()
        );

        storage
            .replace_history_headers(&[skriuw_domain::HistoryHeader {
                note_id: "note-1".into(),
                version_id: "version-old".into(),
                created_at: 1,
                summary: "Old".into(),
                additions: None,
                deletions: None,
                word_count: None,
            }])
            .expect("restore old cache");
        let corrupt_directory = tempdir().expect("temporary directory");
        let repository = Repository::init(corrupt_directory.path()).expect("initialize repository");
        raw_commit(
            &repository,
            "invalid metadata".into(),
            RawContent::Missing,
            &[],
            Some(HISTORY_REF),
        );
        let corrupt_reader = GitHistoryReader::open(corrupt_directory.path()).expect("open reader");

        rebuild_history_cache(&corrupt_reader, &storage).expect_err("corrupt rebuild");
        let snapshot = storage.bootstrap().expect("old cache");
        assert_eq!(snapshot.history_headers.len(), 1);
        assert_eq!(snapshot.history_headers[0].version_id, "version-old");
    }

    #[test]
    fn public_integrity_diagnostics_redact_paths_object_ids_and_backend_text() {
        let directory = tempdir().expect("temporary directory");
        let repository = Repository::init(directory.path()).expect("initialize repository");
        let commit = raw_commit(
            &repository,
            "backend exploded at /private/history.git".into(),
            RawContent::Missing,
            &[],
            Some(HISTORY_REF),
        );
        let report = GitHistoryReader::open(directory.path())
            .expect("open reader")
            .integrity_check()
            .expect("check history");
        let diagnostic = report.diagnostic().to_string();

        assert!(!diagnostic.contains(directory.path().to_string_lossy().as_ref()));
        assert!(!diagnostic.contains(&commit.to_string()));
        assert!(!diagnostic.contains("backend exploded"));
        assert_eq!(
            diagnostic,
            "integrity.backend: Git history integrity check found 4 issue(s)"
        );

        let missing = directory.path().join("secret-repository");
        let diagnostic = GitHistoryReader::open(&missing)
            .expect_err("missing repository")
            .diagnostic()
            .to_string();
        assert!(!diagnostic.contains("secret-repository"));
    }

    fn item(id: &str, revision: i64, markdown: &str) -> PendingHistoryRevision {
        PendingHistoryRevision {
            id: id.into(),
            note_id: "note-1".into(),
            revision,
            markdown: markdown.into(),
            created_at: revision * 1_000,
            attempts: 1,
            provenance: HistoryProvenance::Local,
        }
    }

    fn loose_object_count(root: &std::path::Path) -> usize {
        super::materializer::loose_objects(&root.join(".git/objects"))
            .expect("list loose objects")
            .len()
    }

    #[test]
    fn packs_loose_objects_and_keeps_history_readable() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        let mut versions = Vec::new();
        for revision in 1..=5 {
            versions.push(
                materializer
                    .materialize_revision(&item(
                        &format!("item-{revision}"),
                        revision,
                        &format!("# Revision {revision}"),
                    ))
                    .expect("materialize revision")
                    .version_id,
            );
        }
        let loose = loose_object_count(directory.path());
        assert!(loose > 0);
        assert_eq!(
            materializer
                .pack_loose_objects(loose + 1)
                .expect("skip below threshold"),
            0
        );
        assert_eq!(loose_object_count(directory.path()), loose);

        assert_eq!(
            materializer.pack_loose_objects(1).expect("pack objects"),
            loose
        );
        assert_eq!(loose_object_count(directory.path()), 0);
        assert!(!directory.path().join(".git/skriuw-pack-staging").exists());
        let packs = fs::read_dir(directory.path().join(".git/objects/pack"))
            .expect("pack directory")
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        assert!(packs.iter().any(|name| name.ends_with(".pack")));
        assert!(packs.iter().any(|name| name.ends_with(".idx")));

        let reader = GitHistoryReader::open(directory.path()).expect("open reader");
        let report = reader.integrity_check().expect("integrity check");
        assert!(report.healthy(), "{:?}", report.issues);
        assert_eq!(report.commit_count, 5);
        let version = materializer
            .read_history_version("note-1", &versions[0])
            .expect("read packed version");
        assert_eq!(version.markdown, "# Revision 1");

        let next = materializer
            .materialize_revision(&item("item-6", 6, "# Revision 6"))
            .expect("materialize after packing");
        let repository = Repository::open(directory.path()).expect("open repository");
        let commit = repository
            .find_commit(next.version_id.parse().expect("commit id"))
            .expect("commit after packing");
        assert_eq!(
            commit.parent_id(0).expect("parent").to_string(),
            versions[4]
        );
        assert!(
            reader
                .integrity_check()
                .expect("integrity after packing")
                .healthy()
        );
    }

    #[test]
    fn packing_an_empty_repository_is_a_no_op() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        assert_eq!(materializer.pack_loose_objects(0).expect("pack"), 0);
        assert!(!directory.path().join(".git/skriuw-pack-staging").exists());
    }

    #[test]
    fn a_superseded_version_is_named_after_its_origin() {
        let directory = tempdir().expect("temporary directory");
        let materializer = GitHistoryMaterializer::open(directory.path()).expect("open history");
        materializer
            .materialize_revision(&item("item-1", 1, "# First"))
            .expect("first note");
        let superseded = materializer
            .materialize_revision(&PendingHistoryRevision {
                provenance: HistoryProvenance::Superseded,
                ..item("item-2", 1, "# Lost")
            })
            .expect("superseded version");
        let remote = materializer
            .materialize_revision(&PendingHistoryRevision {
                provenance: HistoryProvenance::Remote,
                ..item("item-3", 2, "# Remote")
            })
            .expect("remote version");

        assert_eq!(
            superseded.summary,
            "Version from another device (superseded)"
        );
        assert_eq!(remote.summary, "Saved revision 2");
        let version = materializer
            .read_history_version("note-1", &superseded.version_id)
            .expect("read superseded version");
        assert_eq!(version.markdown, "# Lost");
    }

    #[derive(Clone, Copy)]
    enum RawContent<'a> {
        Missing,
        Blob(&'a str, &'a [u8]),
        Tree(&'a str),
    }

    fn raw_commit(
        repository: &Repository,
        message: String,
        content: RawContent<'_>,
        parent_ids: &[Oid],
        reference: Option<&str>,
    ) -> Oid {
        let mut root_builder = repository.treebuilder(None).expect("root tree builder");
        if let RawContent::Blob(note_id, _) | RawContent::Tree(note_id) = content {
            let mut notes_builder = repository.treebuilder(None).expect("notes tree builder");
            match content {
                RawContent::Blob(_, bytes) => {
                    let blob = repository.blob(bytes).expect("note blob");
                    notes_builder
                        .insert(format!("{note_id}.md"), blob, 0o100644)
                        .expect("insert note blob");
                }
                RawContent::Tree(_) => {
                    let empty_tree = repository
                        .treebuilder(None)
                        .expect("empty tree builder")
                        .write()
                        .expect("empty tree");
                    notes_builder
                        .insert(format!("{note_id}.md"), empty_tree, 0o040000)
                        .expect("insert note tree");
                }
                RawContent::Missing => unreachable!(),
            }
            let notes = notes_builder.write().expect("notes tree");
            root_builder
                .insert("notes", notes, 0o040000)
                .expect("insert notes tree");
        }
        let tree_id = root_builder.write().expect("root tree");
        let tree = repository.find_tree(tree_id).expect("find root tree");
        let parents = parent_ids
            .iter()
            .map(|id| repository.find_commit(*id).expect("find parent"))
            .collect::<Vec<_>>();
        let parent_refs = parents.iter().collect::<Vec<_>>();
        let signature =
            Signature::new("Skriuw", "history@skriuw.local", &Time::new(1, 0)).expect("signature");
        repository
            .commit(
                reference,
                &signature,
                &signature,
                &message,
                &tree,
                &parent_refs,
            )
            .expect("commit")
    }

    fn valid_message(outbox: &str, note: &str, revision: i64, created_at: i64) -> String {
        format!(
            "Saved note\n\nSkriuw-Outbox: {outbox}\nSkriuw-Note: {note}\nSkriuw-Revision: {revision}\nSkriuw-Created-At: {created_at}"
        )
    }

    fn oid(value: &str) -> Oid {
        Oid::from_str(value).expect("object id")
    }

    fn directory_entries(path: &std::path::Path) -> Vec<String> {
        let mut entries = fs::read_dir(path)
            .expect("read directory")
            .map(|entry| {
                entry
                    .expect("directory entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect::<Vec<_>>();
        entries.sort();
        entries
    }
}
