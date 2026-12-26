//! Reads revisions back, which is what rebuilds the history cache.

use super::integrity::{
    GitHistoryIntegrityError, HistoryIntegrityReport, inspect_history, open_read_only,
};
use super::materializer::valid_identifier;
use git2::{Commit, Oid, Repository};
use skriuw_domain::HistoryHeader;
use skriuw_history::{HistoryReadError, HistoryReader, HistoryVersion};
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct GitHistoryReader {
    pub(super) root: PathBuf,
}

impl GitHistoryReader {
    pub fn open(root: impl AsRef<Path>) -> Result<Self, GitHistoryIntegrityError> {
        let root = root.as_ref().to_path_buf();
        open_read_only(&root)?;
        Ok(Self { root })
    }

    pub fn integrity_check(&self) -> Result<HistoryIntegrityReport, GitHistoryIntegrityError> {
        Ok(inspect_history(&self.root)?.report)
    }

    pub(super) fn validated_headers(&self) -> Result<Vec<HistoryHeader>, HistoryReadError> {
        let inspection = inspect_history(&self.root).map_err(integrity_read_error)?;
        if inspection.report.healthy() {
            Ok(inspection.headers)
        } else {
            Err(HistoryReadError::backend(format!(
                "history integrity check found {} issue(s)",
                inspection.report.issues.len()
            )))
        }
    }
}

impl HistoryReader for GitHistoryReader {
    fn list_headers(&self) -> Result<Vec<HistoryHeader>, HistoryReadError> {
        self.validated_headers()
    }

    fn read_version(
        &self,
        note_id: &str,
        version_id: &str,
    ) -> Result<HistoryVersion, HistoryReadError> {
        if !valid_identifier(note_id) || Oid::from_str(version_id).is_err() {
            return Err(HistoryReadError::NotFound(version_id.into()));
        }
        let repository = Repository::open(&self.root).map_err(read_backend)?;
        read_history_version(&repository, note_id, version_id, true)
    }
}

pub(super) struct CommitMetadata {
    pub(super) header: HistoryHeader,
    pub(super) revision: i64,
}

fn commit_metadata(
    repository: &Repository,
    commit: &Commit<'_>,
    diff_stats: bool,
) -> Result<CommitMetadata, HistoryReadError> {
    let message = commit
        .message()
        .map_err(|_| HistoryReadError::backend("history commit message is not UTF-8"))?;
    let note_id = trailer(message, "Skriuw-Note")
        .filter(|value| valid_identifier(value))
        .ok_or_else(|| HistoryReadError::backend("history commit has invalid note metadata"))?;
    trailer(message, "Skriuw-Outbox")
        .filter(|value| valid_identifier(value))
        .ok_or_else(|| HistoryReadError::backend("history commit has invalid outbox metadata"))?;
    let revision = trailer(message, "Skriuw-Revision")
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|revision| *revision > 0)
        .ok_or_else(|| HistoryReadError::backend("history commit has invalid revision metadata"))?;
    let created_at = trailer(message, "Skriuw-Created-At")
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|created_at| *created_at >= 0)
        .ok_or_else(|| {
            HistoryReadError::backend("history commit has invalid timestamp metadata")
        })?;
    let summary = commit
        .summary()
        .ok()
        .flatten()
        .unwrap_or("Saved note")
        .to_owned();
    let word_count = trailer(message, "Skriuw-Word-Count")
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|count| *count >= 0);
    let (additions, deletions) = if diff_stats {
        let (additions, deletions) =
            revision_diff_stats(repository, commit).map_err(read_backend)?;
        (Some(additions), Some(deletions))
    } else {
        (None, None)
    };
    Ok(CommitMetadata {
        header: HistoryHeader {
            note_id: note_id.into(),
            version_id: commit.id().to_string(),
            created_at,
            summary,
            additions,
            deletions,
            word_count,
        },
        revision,
    })
}

pub(super) fn revision_diff_stats(
    repository: &Repository,
    commit: &Commit<'_>,
) -> Result<(i64, i64), git2::Error> {
    let tree = commit.tree()?;
    let parent_tree = if commit.parent_count() == 0 {
        None
    } else {
        Some(commit.parent(0)?.tree()?)
    };
    let diff = repository.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None)?;
    let stats = diff.stats()?;
    Ok((stats.insertions() as i64, stats.deletions() as i64))
}

pub(super) fn trailer<'a>(message: &'a str, key: &str) -> Option<&'a str> {
    let prefix = format!("{key}: ");
    let mut values = message
        .lines()
        .filter_map(|line| line.strip_prefix(&prefix));
    let value = values.next()?;
    values.next().is_none().then_some(value)
}

fn integrity_read_error(error: GitHistoryIntegrityError) -> HistoryReadError {
    HistoryReadError::backend(error.to_string())
}

pub(super) fn read_history_version(
    repository: &Repository,
    note_id: &str,
    version_id: &str,
    diff_stats: bool,
) -> Result<HistoryVersion, HistoryReadError> {
    if !valid_identifier(note_id) {
        return Err(HistoryReadError::NotFound(version_id.into()));
    }
    let commit_id =
        Oid::from_str(version_id).map_err(|_| HistoryReadError::NotFound(version_id.into()))?;
    let commit = repository.find_commit(commit_id).map_err(|error| {
        if error.code() == git2::ErrorCode::NotFound {
            HistoryReadError::NotFound(version_id.into())
        } else {
            read_backend(error)
        }
    })?;
    let metadata = commit_metadata(repository, &commit, diff_stats)?;
    if metadata.header.note_id != note_id {
        return Err(HistoryReadError::NotFound(version_id.into()));
    }
    let path = PathBuf::from("notes").join(format!("{note_id}.md"));
    let tree = commit.tree().map_err(read_backend)?;
    let entry = tree
        .get_path(&path)
        .map_err(|_| HistoryReadError::NotFound(version_id.into()))?;
    let object = entry.to_object(repository).map_err(read_backend)?;
    let blob = object
        .peel_to_blob()
        .map_err(|_| HistoryReadError::NotFound(version_id.into()))?;
    let markdown = std::str::from_utf8(blob.content())
        .map_err(|error| HistoryReadError::backend(error.to_string()))?
        .to_owned();
    Ok(HistoryVersion {
        header: metadata.header,
        revision: metadata.revision,
        markdown,
    })
}

fn read_backend(error: impl std::fmt::Display) -> HistoryReadError {
    HistoryReadError::backend(error.to_string())
}
