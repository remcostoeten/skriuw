//! Operations parked after a refusal, and the recovery actions on them.

use super::merge::{apply_tolerating_refusal, written_note};
use super::{read_active_connection, read_connection, sql_sequence, sync_validation};
use crate::SqliteWorkspace;
use crate::error::{backend, json_backend};
use crate::sync_discard::restore_discarded_fields;
use crate::sync_heads::record_outbox_targets;
use rusqlite::{OptionalExtension, Transaction, TransactionBehavior, params};
use skriuw_domain::{
    BlockedSyncReason, CanonicalDocument, ClientSyncOperation, ParkedSyncOperation,
    SYNC_RECOVERY_VIEW_VERSION, SyncOperationPayload, SyncRecoveryView,
    WORKSPACE_SYNC_PROTOCOL_VERSION, WorkspaceOperation, WorkspaceOperationEnvelope,
    blocked_reason_is_retryable, requeued_operation, validate_sync_identifier,
    validate_sync_sequence,
};
use skriuw_storage::{StorageError, SyncRecovery};
use uuid::Uuid;

pub(crate) fn insert_blocked_operation(
    transaction: &Transaction<'_>,
    envelope: &WorkspaceOperationEnvelope,
    operation_type: &str,
    reason: BlockedSyncReason,
    created_at: i64,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO sync_blocked_operations(\
                id, operation_type, operation_json, reason_code, created_at\
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                Uuid::new_v4().to_string(),
                operation_type,
                serde_json::to_string(envelope).map_err(json_backend)?,
                reason.code(),
                created_at
            ],
        )
        .map_err(backend)?;
    Ok(())
}

fn read_blocked_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ParkedSyncOperation> {
    let operation_json = row.get::<_, String>(3)?;
    let envelope = serde_json::from_str(&operation_json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            operation_json.len(),
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })?;
    Ok(ParkedSyncOperation {
        id: row.get(0)?,
        operation_type: row.get(1)?,
        reason_code: row.get(2)?,
        envelope,
        created_at: row.get(4)?,
    })
}

pub(super) fn unresolved_blocked_rows(
    connection: &rusqlite::Connection,
    reason_code: Option<&str>,
) -> Result<Vec<ParkedSyncOperation>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, operation_type, reason_code, operation_json, created_at \
             FROM sync_blocked_operations \
             WHERE resolved_at IS NULL AND (?1 IS NULL OR reason_code = ?1) \
             ORDER BY created_at, id",
        )
        .map_err(backend)?;
    statement
        .query_map([reason_code], read_blocked_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn unresolved_blocked_operations(
    transaction: &Transaction<'_>,
) -> Result<Vec<WorkspaceOperation>, StorageError> {
    let mut statement = transaction
        .prepare("SELECT operation_json FROM sync_blocked_operations WHERE resolved_at IS NULL")
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.iter()
        .map(|json| {
            serde_json::from_str::<WorkspaceOperationEnvelope>(json)
                .map(|envelope| envelope.operation)
                .map_err(json_backend)
        })
        .collect()
}

fn unresolved_blocked_row(
    connection: &rusqlite::Connection,
    blocked_id: &str,
) -> Result<Option<ParkedSyncOperation>, StorageError> {
    connection
        .query_row(
            "SELECT id, operation_type, reason_code, operation_json, created_at \
             FROM sync_blocked_operations WHERE id = ?1 AND resolved_at IS NULL",
            [blocked_id],
            read_blocked_row,
        )
        .optional()
        .map_err(backend)
}

fn resolve_blocked_row(
    transaction: &Transaction<'_>,
    blocked_id: &str,
    resolution: &str,
    at: i64,
) -> Result<(), StorageError> {
    let changed = transaction
        .execute(
            "UPDATE sync_blocked_operations \
             SET resolved_at = MAX(?2, created_at), resolution = ?3 \
             WHERE id = ?1 AND resolved_at IS NULL",
            params![blocked_id, at, resolution],
        )
        .map_err(backend)?;
    if changed != 1 {
        return Err(StorageError::NotFound(blocked_id.to_owned()));
    }
    Ok(())
}

/// Moves one blocked operation back into the pending outbox at the tail of
/// the queue and resolves its blocked record as retried, in the caller's
/// transaction, so a crash can never lose or duplicate the operation.
pub(super) fn requeue_blocked_row(
    transaction: &Transaction<'_>,
    row: &ParkedSyncOperation,
    now_ms: i64,
) -> Result<(), StorageError> {
    let active = read_active_connection(transaction)?.ok_or_else(|| {
        StorageError::InvalidOperation(
            "retrying a blocked change requires an active sync connection".into(),
        )
    })?;
    if row.reason_code == BlockedSyncReason::RestoredBackup.code()
        && !matches!(
            row.envelope.operation,
            WorkspaceOperation::SaveDocument { .. } | WorkspaceOperation::SaveSealedDocument { .. }
        )
    {
        apply_tolerating_refusal(transaction, row.envelope.operation.clone())?;
    }
    let canonical = match written_note(&row.envelope.operation) {
        Some(note_id) => canonical_document(transaction, note_id)?,
        None => None,
    };
    let envelope = requeued_operation(&row.envelope, canonical, now_ms).map_err(json_backend)?;
    let operation = ClientSyncOperation {
        operation_id: Uuid::new_v4().to_string(),
        client_sequence: active.next_client_sequence,
        base_server_sequence: active.observed_server_sequence,
        payload: SyncOperationPayload::inline(envelope.clone()),
    };
    operation
        .validate_queued(WORKSPACE_SYNC_PROTOCOL_VERSION)
        .map_err(sync_validation)?;
    transaction
        .execute(
            "INSERT INTO sync_outbox(\
                operation_id, client_sequence, base_server_sequence, operation_json, created_at\
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                operation.operation_id,
                sql_sequence(operation.client_sequence)?,
                sql_sequence(operation.base_server_sequence)?,
                serde_json::to_string(&envelope).map_err(json_backend)?,
                now_ms.max(0)
            ],
        )
        .map_err(backend)?;
    record_outbox_targets(transaction, &operation.operation_id, &envelope.operation)?;
    let next_client_sequence = active
        .next_client_sequence
        .checked_add(1)
        .ok_or_else(|| StorageError::InvalidOperation("sync client sequence exhausted".into()))?;
    validate_sync_sequence("next client sequence", next_client_sequence, false)
        .map_err(sync_validation)?;
    transaction
        .execute(
            "UPDATE sync_connection SET next_client_sequence = ?1 WHERE singleton = 1",
            [sql_sequence(next_client_sequence)?],
        )
        .map_err(backend)?;
    resolve_blocked_row(transaction, &row.id, "retried", now_ms)
}

fn canonical_document(
    transaction: &Transaction<'_>,
    note_id: &str,
) -> Result<Option<CanonicalDocument>, StorageError> {
    let stored = transaction
        .query_row(
            "SELECT document_json, markdown, revision, word_count FROM documents \
             WHERE note_id = ?1",
            [note_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            },
        )
        .optional()
        .map_err(backend)?;
    let Some((document_json, markdown, revision, word_count)) = stored else {
        return Ok(None);
    };
    if let Some(sealed) = crate::lock::sealed_row(transaction, note_id)? {
        return Ok(Some(CanonicalDocument::Sealed {
            sealed: sealed.sealed,
            revision,
        }));
    }
    Ok(Some(CanonicalDocument::Plain {
        document_json,
        markdown,
        revision,
        word_count,
    }))
}

fn node_title(
    connection: &rusqlite::Connection,
    id: Option<&str>,
) -> Result<Option<String>, StorageError> {
    let Some(id) = id else {
        return Ok(None);
    };
    connection
        .query_row(
            "SELECT title FROM workspace_nodes WHERE id = ?1",
            [id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)
}

impl SyncRecovery for SqliteWorkspace {
    fn sync_recovery_view(&self) -> Result<SyncRecoveryView, StorageError> {
        let connection = self.lock()?;
        let mut blocked = Vec::new();
        for row in unresolved_blocked_rows(&connection, None)? {
            let target_title = node_title(&connection, row.target_id())?;
            blocked.push(row.blocked_view(target_title));
        }

        let mut statement = connection
            .prepare(
                "SELECT id, operation_type, reason_code, operation_json, created_at, resolved_at \
                 FROM sync_blocked_operations WHERE resolution = 'discarded' \
                 ORDER BY resolved_at DESC, created_at DESC, id LIMIT 20",
            )
            .map_err(backend)?;
        let discarded_rows = statement
            .query_map([], |row| {
                let blocked = read_blocked_row(row)?;
                Ok((blocked, row.get::<_, i64>(5)?))
            })
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?;
        let mut discarded = Vec::new();
        for (row, discarded_at) in discarded_rows {
            let target_title = node_title(&connection, row.target_id())?;
            discarded.push(row.discarded_view(target_title, discarded_at));
        }

        Ok(SyncRecoveryView {
            view_version: SYNC_RECOVERY_VIEW_VERSION,
            blocked,
            discarded,
        })
    }

    fn retry_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError> {
        validate_sync_identifier("blocked operation id", blocked_id).map_err(sync_validation)?;
        if now_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "sync retry requires a non-negative time".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let row = unresolved_blocked_row(&transaction, blocked_id)?
            .ok_or_else(|| StorageError::NotFound(blocked_id.to_owned()))?;
        if !blocked_reason_is_retryable(&row.reason_code) {
            return Err(StorageError::InvalidOperation(
                "this change can never upload under the current sync protocol; \
                 discard it to clear the record"
                    .into(),
            ));
        }
        requeue_blocked_row(&transaction, &row, now_ms)?;
        transaction.commit().map_err(backend)
    }

    fn discard_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError> {
        validate_sync_identifier("blocked operation id", blocked_id).map_err(sync_validation)?;
        if now_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "sync discard requires a non-negative time".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let row = unresolved_blocked_row(&transaction, blocked_id)?
            .ok_or_else(|| StorageError::NotFound(blocked_id.to_owned()))?;
        resolve_blocked_row(&transaction, blocked_id, "discarded", now_ms)?;
        if let Some(active) = read_connection(&transaction)? {
            restore_discarded_fields(&transaction, &row.envelope.operation, &active.device_id)?;
        }
        transaction.commit().map_err(backend)
    }
}

pub(super) fn unresolved_blocked_count(transaction: &Transaction<'_>) -> Result<i64, StorageError> {
    transaction
        .query_row(
            "SELECT COUNT(*) FROM sync_blocked_operations WHERE resolved_at IS NULL",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(backend)
}
