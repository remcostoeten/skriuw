//! Operations waiting to be pushed: enqueue, coalesce, read and resequence.

use super::blocked::{insert_blocked_operation, unresolved_blocked_operations};
use super::capability::latch_capability;
use super::{read_active_connection, read_connection, row_sequence, sql_sequence, sync_validation};
use crate::error::{backend, json_backend};
use crate::queries::read_settings;
use crate::sync_heads::record_outbox_targets;
use crate::sync_restore::restore_pending;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    DATABASE_VIEWS_EXTENSION, OutboxAdmission, OutboxTail, WorkspaceOperation,
    WorkspaceOperationEnvelope, carried_document, coalesces_into_tail, database_view_operations,
    outbox_admission, validate_sync_sequence,
};
use skriuw_storage::StorageError;
use uuid::Uuid;

pub(super) struct OutboxRow {
    pub(super) operation_id: String,
    pub(super) client_sequence: u64,
    pub(super) base_server_sequence: u64,
    pub(super) operation: WorkspaceOperationEnvelope,
    pub(super) claimed_at: Option<i64>,
    pub(super) next_attempt_at: i64,
}

pub(crate) fn enqueue_sync_operations(
    transaction: &Transaction<'_>,
    operations: &[WorkspaceOperationEnvelope],
) -> Result<(), StorageError> {
    let Some((mut next_client_sequence, base_server_sequence)) = transaction
        .query_row(
            "SELECT next_client_sequence, observed_server_sequence FROM sync_connection \
             WHERE singleton = 1 AND disconnected_at IS NULL",
            [],
            |row| Ok((row_sequence(row, 0)?, row_sequence(row, 1)?)),
        )
        .optional()
        .map_err(backend)?
    else {
        return Ok(());
    };
    let created_at = transaction
        .query_row(
            "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER)",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(backend)?;

    for envelope in operations {
        let admission = outbox_admission(
            envelope,
            Uuid::new_v4().to_string(),
            next_client_sequence,
            base_server_sequence,
        )
        .map_err(sync_validation)?;
        let operation = match admission {
            OutboxAdmission::Skip => continue,
            OutboxAdmission::Block {
                operation_type,
                reason,
            } => {
                insert_blocked_operation(
                    transaction,
                    envelope,
                    operation_type,
                    reason,
                    created_at,
                )?;
                continue;
            }
            OutboxAdmission::Queue(operation) => operation,
        };
        if coalesce_unsent_tail_save(transaction, envelope)? {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO sync_outbox(\
                    operation_id, client_sequence, base_server_sequence, \
                    operation_json, created_at\
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    operation.operation_id,
                    sql_sequence(operation.client_sequence)?,
                    sql_sequence(operation.base_server_sequence)?,
                    serde_json::to_string(&envelope).map_err(json_backend)?,
                    created_at
                ],
            )
            .map_err(backend)?;
        record_outbox_targets(transaction, &operation.operation_id, &envelope.operation)?;
        latch_capability(
            transaction,
            skriuw_domain::operation_capability(&envelope.operation),
        )?;
        next_client_sequence = next_client_sequence.checked_add(1).ok_or_else(|| {
            StorageError::InvalidOperation("sync client sequence exhausted".into())
        })?;
        validate_sync_sequence("next client sequence", next_client_sequence, false)
            .map_err(sync_validation)?;
    }

    let next_client_sequence = sql_sequence(next_client_sequence)?;
    transaction
        .execute(
            "UPDATE sync_connection SET next_client_sequence = ?1 WHERE singleton = 1",
            [next_client_sequence],
        )
        .map_err(backend)?;
    Ok(())
}

const DATABASE_VIEWS_REPLICATED_KEY: &str = "database_views_replicated";

/// Queues the database layouts saved before `SetDatabaseView` replicated,
/// once. A device with no sync connection has nothing to queue, since its
/// first connection replays every layout with the rest of the workspace; a
/// disconnected device waits until it reconnects.
pub(crate) fn replicate_legacy_database_views(
    transaction: &Transaction<'_>,
) -> Result<(), StorageError> {
    let replicated = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_state WHERE key = ?1)",
            [DATABASE_VIEWS_REPLICATED_KEY],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if replicated {
        return Ok(());
    }
    if read_connection(transaction)?.is_some() {
        if read_active_connection(transaction)?.is_none() {
            return Ok(());
        }
        let settings = read_settings(transaction)?;
        let operations: Vec<WorkspaceOperationEnvelope> =
            database_view_operations(settings.extensions.get(DATABASE_VIEWS_EXTENSION))
                .into_iter()
                .map(WorkspaceOperationEnvelope::v1)
                .collect();
        enqueue_sync_operations(transaction, &operations)?;
    }
    mark_database_views_replicated(transaction)
}

pub(super) fn mark_database_views_replicated(
    transaction: &Transaction<'_>,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) VALUES (?1, 'true') \
             ON CONFLICT(key) DO NOTHING",
            [DATABASE_VIEWS_REPLICATED_KEY],
        )
        .map_err(backend)?;
    Ok(())
}

fn coalesce_unsent_tail_save(
    transaction: &Transaction<'_>,
    envelope: &WorkspaceOperationEnvelope,
) -> Result<bool, StorageError> {
    if !matches!(envelope.operation, WorkspaceOperation::SaveDocument { .. }) {
        return Ok(false);
    }
    if restore_pending(transaction)? {
        return Ok(false);
    }
    let tail = transaction
        .query_row(
            "SELECT operation_id, json_extract(operation_json, '$.operation.type'), \
             target_note_id, claimed_by IS NOT NULL, attempts \
             FROM sync_outbox ORDER BY client_sequence DESC LIMIT 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, bool>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()
        .map_err(backend)?;
    let Some((operation_id, operation_type, target_note_id, claimed, attempts)) = tail else {
        return Ok(false);
    };
    let tail = OutboxTail {
        operation_type: &operation_type,
        target_note_id: target_note_id.as_deref(),
        claimed,
        attempts,
    };
    if !coalesces_into_tail(&envelope.operation, &tail) {
        return Ok(false);
    }
    transaction
        .execute(
            "UPDATE sync_outbox SET operation_json = ?2 WHERE operation_id = ?1",
            params![
                operation_id,
                serde_json::to_string(envelope).map_err(json_backend)?
            ],
        )
        .map_err(backend)?;
    Ok(true)
}

pub(super) fn outbox_row_count(transaction: &Transaction<'_>) -> Result<i64, StorageError> {
    transaction
        .query_row("SELECT COUNT(*) FROM sync_outbox", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(backend)
}

pub(super) fn read_outbox_rows(
    transaction: &Transaction<'_>,
    limit: usize,
) -> Result<Vec<OutboxRow>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT operation_id, client_sequence, base_server_sequence, operation_json, \
             claimed_at, next_attempt_at FROM sync_outbox \
             ORDER BY client_sequence LIMIT ?1",
        )
        .map_err(backend)?;
    statement
        .query_map([limit as i64], |row| {
            let operation_json = row.get::<_, String>(3)?;
            let operation = serde_json::from_str(&operation_json).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    operation_json.len(),
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            Ok(OutboxRow {
                operation_id: row.get(0)?,
                client_sequence: row_sequence(row, 1)?,
                base_server_sequence: row_sequence(row, 2)?,
                operation,
                claimed_at: row.get(4)?,
                next_attempt_at: row.get(5)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

/// Renumber the pending queue to be contiguous from `start` after rows were
/// blocked out of it. Blocked rows were never accepted by the server, and
/// `start` is the pre-removal queue head, so the head still matches the
/// server's next expected client sequence. Ascending updates only ever move a
/// sequence down, which keeps the unique constraint satisfied mid-statement.
pub(super) fn resequence_outbox(
    transaction: &Transaction<'_>,
    start: i64,
) -> Result<(), StorageError> {
    let mut statement = transaction
        .prepare("SELECT operation_id, client_sequence FROM sync_outbox ORDER BY client_sequence")
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    drop(statement);
    let mut next = start;
    for (operation_id, client_sequence) in rows {
        if client_sequence < next {
            return Err(StorageError::Backend(
                "sync outbox sequences are below the queue head".into(),
            ));
        }
        if client_sequence != next {
            transaction
                .execute(
                    "UPDATE sync_outbox SET client_sequence = ?2 WHERE operation_id = ?1",
                    params![operation_id, next],
                )
                .map_err(backend)?;
        }
        next = next.checked_add(1).ok_or_else(|| {
            StorageError::InvalidOperation("sync client sequence exhausted".into())
        })?;
    }
    transaction
        .execute(
            "UPDATE sync_connection SET next_client_sequence = ?1 WHERE singleton = 1",
            [next],
        )
        .map_err(backend)?;
    Ok(())
}

pub(super) fn claimed_operation_keys(
    transaction: &Transaction<'_>,
    worker_id: &str,
) -> Result<Vec<(String, u64)>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT operation_id, client_sequence FROM sync_outbox \
             WHERE claimed_by = ?1 ORDER BY client_sequence",
        )
        .map_err(backend)?;
    statement
        .query_map([worker_id], |row| {
            Ok((row.get::<_, String>(0)?, row_sequence(row, 1)?))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(super) fn outbox_operation(
    transaction: &Transaction<'_>,
    operation_id: &str,
) -> Result<Option<OutboxRow>, StorageError> {
    transaction
        .query_row(
            "SELECT operation_id, client_sequence, base_server_sequence, operation_json, \
             claimed_at, next_attempt_at FROM sync_outbox WHERE operation_id = ?1",
            [operation_id],
            |row| {
                let operation_json = row.get::<_, String>(3)?;
                let operation = serde_json::from_str(&operation_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        operation_json.len(),
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok(OutboxRow {
                    operation_id: row.get(0)?,
                    client_sequence: row_sequence(row, 1)?,
                    base_server_sequence: row_sequence(row, 2)?,
                    operation,
                    claimed_at: row.get(4)?,
                    next_attempt_at: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(backend)
}

/// Whether this device holds a document write for the note that has not
/// reached the log yet, queued in the outbox or parked as a blocked
/// operation. A remote author cannot have seen it, so a remote write is
/// concurrent with it no matter how recent its causal base is.
pub(super) fn local_document_write_pending(
    transaction: &Transaction<'_>,
    note_id: &str,
) -> Result<bool, StorageError> {
    let direct = transaction
        .query_row(
            "SELECT EXISTS(\
                SELECT 1 FROM sync_outbox WHERE target_note_id = ?1 \
                AND json_extract(operation_json, '$.operation.type') \
                    IN ('save_document', 'save_sealed_document', 'create_note')\
             ) OR EXISTS(\
                SELECT 1 FROM sync_outbox_targets WHERE entity_kind = 'document' \
                AND entity_id = ?1 AND field_group = 'body'\
             ) OR EXISTS(\
                SELECT 1 FROM sync_blocked_operations WHERE resolved_at IS NULL AND (\
                (json_extract(operation_json, '$.operation.type') \
                    IN ('save_document', 'save_sealed_document') \
                 AND json_extract(operation_json, '$.operation.noteId') = ?1) \
                OR (json_extract(operation_json, '$.operation.type') = 'create_note' \
                 AND json_extract(operation_json, '$.operation.id') = ?1))\
             )",
            [note_id],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if direct {
        return Ok(true);
    }
    Ok(unresolved_blocked_operations(transaction)?
        .iter()
        .any(|operation| {
            carried_document(operation).is_some_and(|document| document.note_id == note_id)
        }))
}
