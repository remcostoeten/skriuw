//! Writes pending revisions into the Git history repository.

use super::reader::{GitHistoryReader, read_history_version, revision_diff_stats, trailer};
use super::{GitHistoryError, HISTORY_REF, history_commit};
use git2::{Odb, Oid, Repository, Signature, Time};
use skriuw_domain::{HistoryHeader, count_words};
use skriuw_history::{
    HistoryMaterializer, HistoryReadError, HistoryReader, HistoryVersion, MaterializationError,
};
use skriuw_storage::{HistoryMaterialization, HistoryProvenance, PendingHistoryRevision};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const PACK_STAGING_DIRECTORY: &str = "skriuw-pack-staging";

pub struct GitHistoryMaterializer {
    root: PathBuf,
    repository: Mutex<Repository>,
}

impl GitHistoryMaterializer {
    pub fn open(root: impl AsRef<Path>) -> Result<Self, GitHistoryError> {
        let root = root.as_ref().to_path_buf();
        fs::create_dir_all(&root)?;
        let repository = match Repository::open(&root) {
            Ok(repository) => repository,
            Err(error) if error.code() == git2::ErrorCode::NotFound => Repository::init(&root)?,
            Err(error) => return Err(error.into()),
        };
        if repository.is_bare() || repository.workdir().is_none() {
            return Err(GitHistoryError::MissingWorktree);
        }
        Ok(Self {
            root,
            repository: Mutex::new(repository),
        })
    }

    pub fn materialize_revision(
        &self,
        item: &PendingHistoryRevision,
    ) -> Result<HistoryMaterialization, GitHistoryError> {
        validate_item(item)?;
        let repository = self
            .repository
            .lock()
            .map_err(|_| GitHistoryError::Poisoned)?;
        if let Some(materialization) = existing_materialization(&repository, &item.id)? {
            return Ok(materialization);
        }

        let relative_path = PathBuf::from("notes").join(format!("{}.md", item.note_id));
        let absolute_path = self.root.join(&relative_path);
        let parent = absolute_path
            .parent()
            .ok_or(GitHistoryError::MissingWorktree)?;
        fs::create_dir_all(parent)?;
        fs::write(&absolute_path, item.markdown.as_bytes())?;

        let mut index = repository.index()?;
        index.read(false)?;
        index.add_path(&relative_path)?;
        index.write()?;
        let tree_id = index.write_tree()?;
        let tree = repository.find_tree(tree_id)?;
        let parent = history_commit(&repository)?;
        let parents = parent.iter().collect::<Vec<_>>();
        let signature = signature(item.created_at)?;
        let summary = summary(item);
        let word_count = count_words(&item.markdown);
        let message = format!(
            "{summary}\n\nSkriuw-Outbox: {}\nSkriuw-Note: {}\nSkriuw-Revision: {}\nSkriuw-Created-At: {}\nSkriuw-Word-Count: {word_count}\nSkriuw-Provenance: {}",
            item.id,
            item.note_id,
            item.revision,
            item.created_at,
            item.provenance.as_str()
        );
        let commit_id = repository.commit(
            Some(HISTORY_REF),
            &signature,
            &signature,
            &message,
            &tree,
            &parents,
        )?;
        repository.set_head(HISTORY_REF)?;
        let commit = repository.find_commit(commit_id)?;
        let (additions, deletions) = revision_diff_stats(&repository, &commit)?;

        Ok(HistoryMaterialization {
            version_id: commit_id.to_string(),
            summary,
            additions,
            deletions,
            word_count: Some(word_count),
        })
    }

    /// Moves loose objects into one new pack once at least `threshold` have
    /// accumulated, so the repository does not grow one file per object
    /// forever. Each object is read back from the staged pack before its
    /// loose file is removed. Returns how many loose objects were packed.
    pub fn pack_loose_objects(&self, threshold: usize) -> Result<usize, GitHistoryError> {
        let repository = self
            .repository
            .lock()
            .map_err(|_| GitHistoryError::Poisoned)?;
        let objects = repository.path().join("objects");
        let staging = repository.path().join(PACK_STAGING_DIRECTORY);
        if staging.to_str().is_none() {
            return Ok(0);
        }
        let loose = loose_objects(&objects)?;
        if loose.is_empty() || loose.len() < threshold {
            return Ok(0);
        }
        remove_staging(&staging)?;
        let published = stage_and_publish_pack(&repository, &objects, &staging, &loose);
        let cleanup = remove_staging(&staging);
        published?;
        cleanup?;
        repository.odb()?.refresh()?;
        for (_, path) in &loose {
            match fs::remove_file(path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
            if let Some(directory) = path.parent() {
                let _ = fs::remove_dir(directory);
            }
        }
        Ok(loose.len())
    }

    pub fn list_history_headers(&self) -> Result<Vec<HistoryHeader>, HistoryReadError> {
        let _guard = self
            .repository
            .lock()
            .map_err(|_| HistoryReadError::backend("history materializer lock is poisoned"))?;
        GitHistoryReader {
            root: self.root.clone(),
        }
        .validated_headers()
    }

    pub fn read_history_version(
        &self,
        note_id: &str,
        version_id: &str,
    ) -> Result<HistoryVersion, HistoryReadError> {
        let repository = self
            .repository
            .lock()
            .map_err(|_| HistoryReadError::backend("history materializer lock is poisoned"))?;
        read_history_version(&repository, note_id, version_id, true)
    }

    /// Reads one version without diffing it against its parent, so the
    /// header carries no `additions` or `deletions`.
    pub fn read_history_version_content(
        &self,
        note_id: &str,
        version_id: &str,
    ) -> Result<HistoryVersion, HistoryReadError> {
        let repository = self
            .repository
            .lock()
            .map_err(|_| HistoryReadError::backend("history materializer lock is poisoned"))?;
        read_history_version(&repository, note_id, version_id, false)
    }
}

impl HistoryMaterializer for GitHistoryMaterializer {
    fn materialize(
        &self,
        item: &PendingHistoryRevision,
    ) -> Result<HistoryMaterialization, MaterializationError> {
        self.materialize_revision(item)
            .map_err(|error| MaterializationError::new(error.to_string()))
    }
}

impl HistoryReader for GitHistoryMaterializer {
    fn list_headers(&self) -> Result<Vec<HistoryHeader>, HistoryReadError> {
        self.list_history_headers()
    }

    fn read_version(
        &self,
        note_id: &str,
        version_id: &str,
    ) -> Result<HistoryVersion, HistoryReadError> {
        self.read_history_version(note_id, version_id)
    }
}

fn validate_item(item: &PendingHistoryRevision) -> Result<(), GitHistoryError> {
    if !valid_identifier(&item.id) {
        return Err(GitHistoryError::InvalidIdentifier("item id"));
    }
    if !valid_identifier(&item.note_id) {
        return Err(GitHistoryError::InvalidIdentifier("note id"));
    }
    if item.created_at < 0 {
        return Err(GitHistoryError::InvalidTimestamp);
    }
    if item.revision < 1 {
        return Err(GitHistoryError::InvalidRevision);
    }
    Ok(())
}

pub(super) fn valid_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn existing_materialization(
    repository: &Repository,
    item_id: &str,
) -> Result<Option<HistoryMaterialization>, GitHistoryError> {
    let Some(commit) = history_commit(repository)? else {
        return Ok(None);
    };
    let message = commit.message().unwrap_or_default();
    let expected_trailer = format!("Skriuw-Outbox: {item_id}");
    let matches_item = message.lines().any(|line| line == expected_trailer);
    if !matches_item {
        return Ok(None);
    }
    let (additions, deletions) = revision_diff_stats(repository, &commit)?;
    Ok(Some(HistoryMaterialization {
        version_id: commit.id().to_string(),
        summary: commit
            .summary()
            .ok()
            .flatten()
            .unwrap_or("Saved note")
            .into(),
        additions,
        deletions,
        word_count: trailer(message, "Skriuw-Word-Count")
            .and_then(|value| value.parse::<i64>().ok())
            .filter(|count| *count >= 0),
    }))
}

pub(super) fn loose_objects(objects: &Path) -> Result<Vec<(Oid, PathBuf)>, GitHistoryError> {
    let entries = match fs::read_dir(objects) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut loose = Vec::new();
    for entry in entries {
        let entry = entry?;
        let Some(prefix) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if prefix.len() != 2 || !is_hex(&prefix) || !entry.file_type()?.is_dir() {
            continue;
        }
        for object in fs::read_dir(entry.path())? {
            let object = object?;
            let Some(suffix) = object.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if suffix.len() != 38 || !is_hex(&suffix) || !object.file_type()?.is_file() {
                continue;
            }
            if let Ok(id) = Oid::from_str(&format!("{prefix}{suffix}")) {
                loose.push((id, object.path()));
            }
        }
    }
    Ok(loose)
}

fn is_hex(value: &str) -> bool {
    value
        .bytes()
        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn remove_staging(staging: &Path) -> Result<(), GitHistoryError> {
    match fs::remove_dir_all(staging) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

/// Writes every loose object into a pack outside `objects/`, reads each one
/// back through an object database that sees only that pack, and then moves
/// the pack into place with its index last so readers never see a pack
/// without every object.
fn stage_and_publish_pack(
    repository: &Repository,
    objects: &Path,
    staging: &Path,
    loose: &[(Oid, PathBuf)],
) -> Result<(), GitHistoryError> {
    let staged_packs = staging.join("pack");
    fs::create_dir_all(&staged_packs)?;
    let mut builder = repository.packbuilder()?;
    for (id, _) in loose {
        builder.insert_object(*id, None)?;
    }
    builder.write(&staged_packs, 0)?;
    drop(builder);
    {
        let staging_path = staging
            .to_str()
            .ok_or(GitHistoryError::InvalidIdentifier("pack staging path"))?;
        let verifier = Odb::new()?;
        verifier.add_disk_alternate(staging_path)?;
        for (id, _) in loose {
            if verifier.read(*id)?.id() != *id {
                return Err(GitHistoryError::PackVerification);
            }
        }
    }
    let target = objects.join("pack");
    fs::create_dir_all(&target)?;
    let mut staged = fs::read_dir(&staged_packs)?
        .map(|entry| entry.map(|entry| entry.path()))
        .collect::<Result<Vec<_>, _>>()?;
    staged.sort_by_key(|path| path.extension().is_some_and(|extension| extension == "idx"));
    for path in staged {
        let Some(name) = path.file_name() else {
            continue;
        };
        let destination = target.join(name);
        if destination.exists() {
            continue;
        }
        fs::rename(&path, &destination)?;
    }
    Ok(())
}

pub(super) fn signature(created_at: i64) -> Result<Signature<'static>, GitHistoryError> {
    let seconds = created_at
        .checked_div(1_000)
        .ok_or(GitHistoryError::InvalidTimestamp)?;
    Ok(Signature::new(
        "Skriuw",
        "history@skriuw.local",
        &Time::new(seconds, 0),
    )?)
}

pub(super) fn summary(item: &PendingHistoryRevision) -> String {
    match item.provenance {
        HistoryProvenance::Superseded => "Version from another device (superseded)".into(),
        HistoryProvenance::Local | HistoryProvenance::Remote if item.revision == 1 => {
            "Created note".into()
        }
        HistoryProvenance::Local | HistoryProvenance::Remote => {
            format!("Saved revision {}", item.revision)
        }
    }
}
