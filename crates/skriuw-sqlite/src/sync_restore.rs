use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    BlockedSyncReason, WorkspaceOperation, WorkspaceOperationEnvelope, carried_document,
};
use skriuw_storage::StorageError;

use crate::error::{backend, json_backend};
use crate::lock;
use crate::operations::{node_kind, preserve_document_version};
use crate::sync::{insert_blocked_operation, sql_sequence};

pub(crate) fn mark_restored(connection: &rusqlite::Connection) -> Result<(), StorageError> {
    connection
        .execute("UPDATE sync_connection SET restored = 1", [])
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn restore_pending(connection: &rusqlite::Connection) -> Result<bool, StorageError> {
    connection
        .prepare_cached("SELECT restored FROM sync_connection WHERE singleton = 1")
        .map_err(backend)?
        .query_row([], |row| row.get(0))
        .optional()
        .map_err(backend)
        .map(Option::unwrap_or_default)
}

/// Ends the pull-first phase of a restored database: the client sequence
/// continues after the last one the server has seen from this device. Refuses
/// while only the server knows that number.
pub(crate) fn finish_restore(
    transaction: &Transaction<'_>,
    device_id: &str,
    server_last: Option<u64>,
) -> Result<bool, StorageError> {
    let log_lost = transaction
        .query_row(
            "SELECT restored_log_lost FROM sync_connection WHERE singleton = 1",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if log_lost && server_last.is_none() {
        return Ok(false);
    }
    let known = transaction
        .query_row(
            "SELECT MAX(\
                COALESCE(\
                    (SELECT MIN(client_sequence) - 1 FROM sync_outbox), \
                    (SELECT next_client_sequence - 1 FROM sync_connection WHERE singleton = 1)\
                ), \
                COALESCE((\
                    SELECT MAX(client_sequence) FROM sync_received_operations \
                    WHERE device_id = ?1\
                ), 0))",
            [device_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(backend)?;
    let last = known.max(sql_sequence(server_last.unwrap_or_default())?);
    renumber_outbox(transaction, last + 1)?;
    transaction
        .execute(
            "UPDATE sync_connection SET restored = 0, restored_log_lost = 0 WHERE singleton = 1",
            [],
        )
        .map_err(backend)?;
    Ok(true)
}

/// Numbers the whole queue from `start`, up or down. The column is unique,
/// so every row first moves above all old and new numbers.
fn renumber_outbox(transaction: &Transaction<'_>, start: i64) -> Result<(), StorageError> {
    let rows = {
        let mut statement = transaction
            .prepare("SELECT operation_id FROM sync_outbox ORDER BY client_sequence")
            .map_err(backend)?;
        statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    let count = i64::try_from(rows.len()).unwrap_or(i64::MAX);
    let parking = transaction
        .query_row(
            "SELECT COALESCE(MAX(client_sequence), 0) FROM sync_outbox",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(backend)?
        .max(start.saturating_add(count))
        .saturating_add(1);
    for base in [parking, start] {
        for (operation_id, sequence) in rows.iter().zip(base..) {
            transaction
                .execute(
                    "UPDATE sync_outbox SET client_sequence = ?2, claimed_by = NULL, \
                     claimed_at = NULL, attempts = 0, next_attempt_at = 0 \
                     WHERE operation_id = ?1",
                    params![operation_id, sequence],
                )
                .map_err(backend)?;
        }
    }
    transaction
        .execute(
            "UPDATE sync_connection SET next_client_sequence = ?1 WHERE singleton = 1",
            [start.saturating_add(count)],
        )
        .map_err(backend)?;
    Ok(())
}

/// The log no longer reaches back to the backup. Everything unsent moves to
/// the blocked list and every unsent body into history, so the database can
/// be rebuilt from a checkpoint without losing text.
pub(crate) fn park_restored_outbox(
    transaction: &Transaction<'_>,
    now_ms: i64,
) -> Result<(), StorageError> {
    let rows = {
        let mut statement = transaction
            .prepare("SELECT operation_json FROM sync_outbox ORDER BY client_sequence")
            .map_err(backend)?;
        statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    for json in rows {
        let envelope =
            serde_json::from_str::<WorkspaceOperationEnvelope>(&json).map_err(json_backend)?;
        if let Some((note_id, markdown)) = written_body(&envelope.operation)
            && node_kind(transaction, note_id)?.is_some()
            && !lock::node_locked(transaction, note_id)?
        {
            preserve_document_version(transaction, note_id, markdown, now_ms)?;
        }
        insert_blocked_operation(
            transaction,
            &envelope,
            envelope.operation.sync_policy().operation_type,
            BlockedSyncReason::RestoredBackup,
            now_ms.max(0),
        )?;
    }
    transaction
        .execute_batch(
            "DELETE FROM sync_outbox;\
             UPDATE sync_connection SET restored_log_lost = 1 WHERE singleton = 1;",
        )
        .map_err(backend)
}

fn written_body(operation: &WorkspaceOperation) -> Option<(&str, &str)> {
    match operation {
        WorkspaceOperation::SaveDocument {
            note_id, markdown, ..
        } => Some((note_id, markdown)),
        WorkspaceOperation::CreateNote { id, markdown, .. } => Some((id, markdown)),
        _ => carried_document(operation)
            .map(|document| (document.note_id.as_str(), document.markdown.as_str())),
    }
}
