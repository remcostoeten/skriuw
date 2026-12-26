//! Read-only verification of the history repository.

use super::HISTORY_REF;
use super::materializer::valid_identifier;
use super::reader::{revision_diff_stats, trailer};
use git2::{Commit, ObjectType, Repository, RepositoryOpenFlags};
use skriuw_domain::HistoryHeader;
use skriuw_storage::{Diagnostic, DiagnosticCategory, DiagnosticContext};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HistoryMetadataField {
    CommitMessage,
    Outbox,
    Note,
    Revision,
    CreatedAt,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HistoryIntegrityIssue {
    InvalidHistoryReference,
    MergeCommit,
    BrokenAncestry,
    InvalidMetadata(HistoryMetadataField),
    DuplicateOutbox,
    DuplicateNoteRevision,
    MissingNoteContent,
    NonBlobNoteContent,
    InvalidMarkdownUtf8,
    UnreadableDiff,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryIntegrityReport {
    pub commit_count: usize,
    pub note_count: usize,
    pub issues: Vec<HistoryIntegrityIssue>,
}

impl HistoryIntegrityReport {
    #[must_use]
    pub fn healthy(&self) -> bool {
        self.issues.is_empty()
    }

    #[must_use]
    pub fn diagnostic(&self) -> Diagnostic {
        Diagnostic::new(
            DiagnosticContext::Integrity,
            DiagnosticCategory::Backend,
            format!(
                "Git history integrity check found {} issue(s)",
                self.issues.len()
            ),
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum GitHistoryIntegrityError {
    #[error("history repository was not found")]
    MissingRepository,
    #[error("history repository is not a repository")]
    NotRepository,
    #[error("history repository could not be read")]
    UnreadableRepository,
    #[error("history repository is bare")]
    BareRepository,
    #[error("history repository has no worktree")]
    MissingWorktree,
}

impl GitHistoryIntegrityError {
    #[must_use]
    pub fn diagnostic(self) -> Diagnostic {
        let (category, message) = match self {
            Self::MissingRepository => (
                DiagnosticCategory::NotFound,
                "history repository was not found",
            ),
            Self::NotRepository => (
                DiagnosticCategory::InvalidInput,
                "history repository is not a valid repository",
            ),
            Self::UnreadableRepository => (
                DiagnosticCategory::Backend,
                "history repository could not be read",
            ),
            Self::BareRepository => (
                DiagnosticCategory::InvalidInput,
                "history repository must not be bare",
            ),
            Self::MissingWorktree => (
                DiagnosticCategory::InvalidInput,
                "history repository must have a worktree",
            ),
        };
        Diagnostic::new(DiagnosticContext::Integrity, category, message)
    }
}

pub(super) struct HistoryInspection {
    pub(super) report: HistoryIntegrityReport,
    pub(super) headers: Vec<HistoryHeader>,
}

pub(super) fn open_read_only(root: &Path) -> Result<Repository, GitHistoryIntegrityError> {
    match fs::metadata(root) {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Err(GitHistoryIntegrityError::NotRepository),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(GitHistoryIntegrityError::MissingRepository);
        }
        Err(_) => return Err(GitHistoryIntegrityError::UnreadableRepository),
    }
    let repository = Repository::open_ext(
        root,
        RepositoryOpenFlags::NO_SEARCH,
        std::iter::empty::<&Path>(),
    )
    .map_err(|error| match error.code() {
        git2::ErrorCode::NotFound | git2::ErrorCode::Invalid => {
            GitHistoryIntegrityError::NotRepository
        }
        _ => GitHistoryIntegrityError::UnreadableRepository,
    })?;
    if repository.is_bare() {
        return Err(GitHistoryIntegrityError::BareRepository);
    }
    if repository.workdir().is_none() {
        return Err(GitHistoryIntegrityError::MissingWorktree);
    }
    Ok(repository)
}

pub(super) fn inspect_history(root: &Path) -> Result<HistoryInspection, GitHistoryIntegrityError> {
    let repository = open_read_only(root)?;
    let reference = match repository.find_reference(HISTORY_REF) {
        Ok(reference) => reference,
        Err(error) if error.code() == git2::ErrorCode::NotFound => {
            return Ok(HistoryInspection {
                report: HistoryIntegrityReport {
                    commit_count: 0,
                    note_count: 0,
                    issues: Vec::new(),
                },
                headers: Vec::new(),
            });
        }
        Err(_) => return Err(GitHistoryIntegrityError::UnreadableRepository),
    };
    let mut issues = Vec::new();
    let tip = match reference.peel_to_commit() {
        Ok(commit) => Some(commit),
        Err(_) => {
            issues.push(HistoryIntegrityIssue::InvalidHistoryReference);
            None
        }
    };
    let mut commit_count = 0;
    let mut notes = HashSet::new();
    let mut outboxes = HashSet::new();
    let mut note_revisions = HashSet::new();
    let mut visited = HashSet::new();
    let mut headers = Vec::new();
    let mut pending = tip.into_iter().collect::<Vec<_>>();

    while let Some(commit) = pending.pop() {
        if !visited.insert(commit.id()) {
            continue;
        }
        commit_count += 1;
        if commit.parent_count() > 1 {
            issues.push(HistoryIntegrityIssue::MergeCommit);
        }

        let metadata = inspect_commit_metadata(&repository, &commit, &mut issues);
        if let Some(metadata) = metadata {
            if !outboxes.insert(metadata.outbox) {
                issues.push(HistoryIntegrityIssue::DuplicateOutbox);
            }
            if !note_revisions.insert((metadata.header.note_id.clone(), metadata.revision)) {
                issues.push(HistoryIntegrityIssue::DuplicateNoteRevision);
            }
            notes.insert(metadata.header.note_id.clone());
            inspect_note_content(&repository, &commit, &metadata.header.note_id, &mut issues);
            headers.push(metadata.header);
        }

        for parent_index in (0..commit.parent_count()).rev() {
            match commit.parent(parent_index) {
                Ok(parent) => pending.push(parent),
                Err(_) => {
                    issues.push(HistoryIntegrityIssue::BrokenAncestry);
                }
            }
        }
    }

    Ok(HistoryInspection {
        report: HistoryIntegrityReport {
            commit_count,
            note_count: notes.len(),
            issues,
        },
        headers,
    })
}

pub(super) struct IntegrityCommitMetadata {
    pub(super) header: HistoryHeader,
    pub(super) outbox: String,
    pub(super) revision: i64,
}

fn inspect_commit_metadata(
    repository: &Repository,
    commit: &Commit<'_>,
    issues: &mut Vec<HistoryIntegrityIssue>,
) -> Option<IntegrityCommitMetadata> {
    let Ok(message) = commit.message() else {
        issues.push(HistoryIntegrityIssue::InvalidMetadata(
            HistoryMetadataField::CommitMessage,
        ));
        return None;
    };
    let outbox = inspect_identifier_trailer(
        message,
        "Skriuw-Outbox",
        HistoryMetadataField::Outbox,
        issues,
    );
    let note_id =
        inspect_identifier_trailer(message, "Skriuw-Note", HistoryMetadataField::Note, issues);
    let revision = inspect_number_trailer(
        message,
        "Skriuw-Revision",
        HistoryMetadataField::Revision,
        |value| value > 0,
        issues,
    );
    let created_at = inspect_number_trailer(
        message,
        "Skriuw-Created-At",
        HistoryMetadataField::CreatedAt,
        |value| value >= 0,
        issues,
    );
    let (Some(outbox), Some(note_id), Some(revision), Some(created_at)) =
        (outbox, note_id, revision, created_at)
    else {
        return None;
    };
    let summary = commit
        .summary()
        .ok()
        .flatten()
        .unwrap_or("Saved note")
        .to_owned();
    let (additions, deletions) = match revision_diff_stats(repository, commit) {
        Ok(stats) => stats,
        Err(_) => {
            issues.push(HistoryIntegrityIssue::UnreadableDiff);
            return None;
        }
    };
    Some(IntegrityCommitMetadata {
        header: HistoryHeader {
            note_id,
            version_id: commit.id().to_string(),
            created_at,
            summary,
            additions: Some(additions),
            deletions: Some(deletions),
            word_count: trailer(message, "Skriuw-Word-Count")
                .and_then(|value| value.parse::<i64>().ok())
                .filter(|count| *count >= 0),
        },
        outbox,
        revision,
    })
}

fn inspect_identifier_trailer(
    message: &str,
    key: &str,
    field: HistoryMetadataField,
    issues: &mut Vec<HistoryIntegrityIssue>,
) -> Option<String> {
    let value = trailer(message, key).filter(|value| valid_identifier(value));
    if value.is_none() {
        issues.push(HistoryIntegrityIssue::InvalidMetadata(field));
    }
    value.map(str::to_owned)
}

fn inspect_number_trailer(
    message: &str,
    key: &str,
    field: HistoryMetadataField,
    valid: impl FnOnce(i64) -> bool,
    issues: &mut Vec<HistoryIntegrityIssue>,
) -> Option<i64> {
    let value = trailer(message, key)
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|value| valid(*value));
    if value.is_none() {
        issues.push(HistoryIntegrityIssue::InvalidMetadata(field));
    }
    value
}

fn inspect_note_content(
    repository: &Repository,
    commit: &Commit<'_>,
    note_id: &str,
    issues: &mut Vec<HistoryIntegrityIssue>,
) {
    let path = PathBuf::from("notes").join(format!("{note_id}.md"));
    let Ok(tree) = commit.tree() else {
        issues.push(HistoryIntegrityIssue::MissingNoteContent);
        return;
    };
    let Ok(entry) = tree.get_path(&path) else {
        issues.push(HistoryIntegrityIssue::MissingNoteContent);
        return;
    };
    if entry.kind() != Some(ObjectType::Blob) {
        issues.push(HistoryIntegrityIssue::NonBlobNoteContent);
        return;
    }
    let Ok(blob) = repository.find_blob(entry.id()) else {
        issues.push(HistoryIntegrityIssue::MissingNoteContent);
        return;
    };
    if std::str::from_utf8(blob.content()).is_err() {
        issues.push(HistoryIntegrityIssue::InvalidMarkdownUtf8);
    }
}
