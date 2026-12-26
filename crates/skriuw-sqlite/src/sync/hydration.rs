//! Replacing a workspace with a remote one while keeping local history.

use super::blocked::unresolved_blocked_count;
use super::outbox::outbox_row_count;
use crate::error::backend;
use rusqlite::{Transaction, params};
use skriuw_storage::{StorageError, SyncConnection};
use std::collections::BTreeMap;

/// Hydration replaces canonical state wholesale, so it is only legal while
/// this device has contributed nothing the server or the log could know about.
pub(super) fn require_hydration_precondition(
    transaction: &Transaction<'_>,
    active: &SyncConnection,
) -> Result<(), StorageError> {
    if active.observed_server_sequence != 0 {
        return Err(StorageError::InvalidOperation(
            "checkpoint hydration is only allowed before the first pull".into(),
        ));
    }
    if active.next_client_sequence != 1 {
        return Err(StorageError::InvalidOperation(
            "checkpoint hydration is only allowed before the first push".into(),
        ));
    }
    let received = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_received_operations)",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if received {
        return Err(StorageError::InvalidOperation(
            "checkpoint hydration is only allowed before any operation was received".into(),
        ));
    }
    if outbox_row_count(transaction)? > 0 || unresolved_blocked_count(transaction)? > 0 {
        return Err(StorageError::InvalidOperation(
            "checkpoint hydration cannot discard pending local operations".into(),
        ));
    }
    Ok(())
}

pub(super) struct HistoryRow {
    pub(super) id: String,
    pub(super) note_id: String,
    pub(super) revision: i64,
    pub(super) markdown: String,
    pub(super) created_at: i64,
    pub(super) claimed_by: Option<String>,
    pub(super) claimed_at: Option<i64>,
    pub(super) attempts: i64,
    pub(super) last_error: Option<String>,
    pub(super) next_attempt_at: i64,
    pub(super) provenance: String,
}

pub(super) fn read_history_rows(
    transaction: &Transaction<'_>,
) -> Result<Vec<HistoryRow>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT id, note_id, revision, markdown, created_at, claimed_by, claimed_at, \
             attempts, last_error, next_attempt_at, provenance FROM history_outbox \
             ORDER BY note_id, revision, provenance",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(HistoryRow {
                id: row.get(0)?,
                note_id: row.get(1)?,
                revision: row.get(2)?,
                markdown: row.get(3)?,
                created_at: row.get(4)?,
                claimed_by: row.get(5)?,
                claimed_at: row.get(6)?,
                attempts: row.get(7)?,
                last_error: row.get(8)?,
                next_attempt_at: row.get(9)?,
                provenance: row.get(10)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

/// Pending history for notes the checkpoint still contains survives a
/// rebuild. Rows at or below the archive's revision are lifted above it, and
/// the canonical revision is raised past the highest carried row so later
/// local saves never reuse a carried revision number.
pub(super) fn carry_history_rows(
    transaction: &Transaction<'_>,
    rows: &[HistoryRow],
    archive_revisions: &BTreeMap<&str, i64>,
) -> Result<usize, StorageError> {
    let mut by_note = BTreeMap::<&str, Vec<&HistoryRow>>::new();
    for row in rows {
        if archive_revisions.contains_key(row.note_id.as_str()) {
            by_note.entry(row.note_id.as_str()).or_default().push(row);
        }
    }
    let mut carried = 0;
    for (note_id, rows) in by_note {
        let archive_revision = archive_revisions[note_id];
        let lowest = rows.iter().map(|row| row.revision).min().unwrap_or(1);
        let highest = rows.iter().map(|row| row.revision).max().unwrap_or(1);
        let shift = if lowest <= archive_revision {
            archive_revision.saturating_sub(lowest).saturating_add(1)
        } else {
            0
        };
        for row in rows {
            transaction
                .execute(
                    "INSERT INTO history_outbox(\
                         id, note_id, revision, markdown, created_at, claimed_by, claimed_at, \
                         attempts, last_error, next_attempt_at, provenance\
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        row.id,
                        row.note_id,
                        row.revision.saturating_add(shift),
                        row.markdown,
                        row.created_at,
                        row.claimed_by,
                        row.claimed_at,
                        row.attempts,
                        row.last_error,
                        row.next_attempt_at,
                        row.provenance
                    ],
                )
                .map_err(backend)?;
            carried += 1;
        }
        transaction
            .execute(
                "UPDATE documents SET revision = MAX(revision, ?2) WHERE note_id = ?1",
                params![note_id, highest.saturating_add(shift)],
            )
            .map_err(backend)?;
    }
    Ok(carried)
}

pub(super) struct HistoryCacheRow {
    pub(super) note_id: String,
    pub(super) version_id: String,
    pub(super) created_at: i64,
    pub(super) summary: String,
    pub(super) additions: Option<i64>,
    pub(super) deletions: Option<i64>,
    pub(super) word_count: Option<i64>,
}

pub(super) fn read_history_cache_rows(
    transaction: &Transaction<'_>,
) -> Result<Vec<HistoryCacheRow>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT note_id, version_id, created_at, summary, additions, deletions, word_count \
             FROM history_cache ORDER BY note_id, created_at, version_id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(HistoryCacheRow {
                note_id: row.get(0)?,
                version_id: row.get(1)?,
                created_at: row.get(2)?,
                summary: row.get(3)?,
                additions: row.get(4)?,
                deletions: row.get(5)?,
                word_count: row.get(6)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}
