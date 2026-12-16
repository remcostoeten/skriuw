use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, Transaction, TransactionBehavior, params};
use skriuw_domain::{
    BlockedSyncReason, CLIENT_SYNC_CAPABILITY, CanonicalDocument, ClientSyncOperation,
    DATABASE_VIEWS_EXTENSION, GateFacts, InitialSyncError, LOCAL_CALENDAR_CAPABILITY,
    NodePlacement, OperationAck, OutboxAdmission, OutboxTail, ParkedSyncOperation,
    RemoteApplyErrorKind, RemoteApplyFailure, RemoteOperationDecision, RemoteTargetState,
    ReplicatedWorkspaceOperation, SYNC_CAPABILITY_VIEW_VERSION, SYNC_RECOVERY_VIEW_VERSION,
    SupersededNoteState, SyncCapabilityView, SyncConflictReason, SyncOperationPayload,
    SyncRecoveryView, SyncValidationError, SyncWriteTarget, WORKSPACE_SYNC_PROTOCOL_VERSION,
    WorkspaceArchive, WorkspaceOperation, WorkspaceOperationEnvelope, blocked_reason_is_retryable,
    blocking_requires_release, carried_document, coalesces_into_tail, database_view_operations,
    document_write_target, documents_equivalent, initial_sync_operations, new_operation_gate,
    outbox_admission, primary_write_target, reconcile_remote_operation, remote_apply_failure,
    requeued_operation, secondary_write, stored_database_view, superseded_document_plan,
    sync_write_targets, task_record_half, validate_sync_identifier, validate_sync_sequence,
};
use skriuw_storage::{
    BlockedSyncOperation, Diagnostic, DiagnosticContext, HistoryProvenance, ImportSummary,
    NewSyncConnection, PendingSyncBatch, RemoteSyncApplyOutcome, StorageError, SyncConnection,
    SyncRecovery, SyncTombstone, WorkspaceSeal, WorkspaceSyncQueue,
};
use uuid::Uuid;

use crate::error::{backend, json_backend};
use crate::operations::{
    apply_operations_in_transaction, count_words, node_is_available, preserve_document_version,
    reconcile_note_tasks, require_worker,
};
use crate::queries::{read_settings, read_snapshot};
use crate::sync_discard::restore_discarded_fields;
use crate::sync_heads::{
    advance_entity_heads, local_write_outranks, outranking_local_operations, prune_entity_heads,
    record_outbox_targets,
};
use crate::sync_restore::{finish_restore, park_restored_outbox, restore_pending};
use crate::{SqliteWorkspace, replace_workspace_in_transaction};

struct OutboxRow {
    operation_id: String,
    client_sequence: u64,
    base_server_sequence: u64,
    operation: WorkspaceOperationEnvelope,
    claimed_at: Option<i64>,
    next_attempt_at: i64,
}

struct ReceivedOperationRow {
    device_id: String,
    client_sequence: u64,
    base_server_sequence: u64,
    server_sequence: u64,
    operation_json: String,
    outcome: String,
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

fn mark_database_views_replicated(transaction: &Transaction<'_>) -> Result<(), StorageError> {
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

fn unresolved_blocked_rows(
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
fn requeue_blocked_row(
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

impl WorkspaceSyncQueue for SqliteWorkspace {
    fn sync_connection(&self) -> Result<Option<SyncConnection>, StorageError> {
        let connection = self.lock()?;
        read_active_connection(&connection)
    }

    fn workspace_seal(&self) -> Result<Option<WorkspaceSeal>, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                "SELECT key_id, scheme, key_material, enabled_at, sealed_checkpoint_at, \
                 encrypted_from_server_sequence, workspace_id \
                 FROM sync_encryption WHERE singleton = 1",
                [],
                |row| {
                    Ok(WorkspaceSeal {
                        workspace_id: row.get(6)?,
                        key_id: row.get(0)?,
                        scheme: row.get(1)?,
                        key_material: row.get::<_, Vec<u8>>(2)?.into(),
                        enabled_at: row.get(3)?,
                        sealed_checkpoint_at: row.get(4)?,
                        encrypted_from_server_sequence: row_sequence(row, 5)?,
                    })
                },
            )
            .optional()
            .map_err(backend)
    }

    fn set_workspace_seal(&self, seal: &WorkspaceSeal) -> Result<(), StorageError> {
        if seal.workspace_id.is_empty()
            || seal.key_id.is_empty()
            || seal.scheme.is_empty()
            || seal.key_material.is_empty()
        {
            return Err(StorageError::InvalidOperation(
                "a workspace seal needs a workspace, a key id, a scheme, and key material".into(),
            ));
        }
        let connection = self.lock()?;
        connection
            .execute(
                "INSERT INTO sync_encryption( \
                     singleton, key_id, scheme, key_material, enabled_at, sealed_checkpoint_at, \
                     encrypted_from_server_sequence, workspace_id \
                 ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7) \
                 ON CONFLICT(singleton) DO UPDATE SET \
                     workspace_id = excluded.workspace_id, \
                     key_id = excluded.key_id, scheme = excluded.scheme, \
                     key_material = excluded.key_material, enabled_at = excluded.enabled_at, \
                     sealed_checkpoint_at = excluded.sealed_checkpoint_at, \
                     encrypted_from_server_sequence = excluded.encrypted_from_server_sequence",
                params![
                    seal.key_id,
                    seal.scheme,
                    seal.key_material.as_slice(),
                    seal.enabled_at.max(0),
                    seal.sealed_checkpoint_at,
                    sql_sequence(seal.encrypted_from_server_sequence)?,
                    seal.workspace_id,
                ],
            )
            .map_err(backend)?;
        Ok(())
    }

    fn clear_workspace_seal(&self) -> Result<(), StorageError> {
        let connection = self.lock()?;
        connection
            .execute("DELETE FROM sync_encryption WHERE singleton = 1", [])
            .map_err(backend)?;
        Ok(())
    }

    fn connect_sync(&self, requested: &NewSyncConnection) -> Result<SyncConnection, StorageError> {
        validate_connection(requested)?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let existing = transaction
            .query_row(
                "SELECT workspace_id, device_id FROM sync_connection WHERE singleton = 1",
                [],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(backend)?;
        if let Some((workspace_id, device_id)) = existing {
            if workspace_id != requested.workspace_id || device_id != requested.device_id {
                return Err(StorageError::InvalidOperation(
                    "workspace is already associated with a different sync identity".into(),
                ));
            }
            transaction
                .execute(
                    "UPDATE sync_connection SET connected_at = ?1, disconnected_at = NULL, \
                     observed_server_sequence = MAX(observed_server_sequence, ?2) \
                     WHERE singleton = 1",
                    params![
                        requested.connected_at,
                        sql_sequence(requested.observed_server_sequence)?
                    ],
                )
                .map_err(backend)?;
            replicate_legacy_database_views(&transaction)?;
        } else {
            // A missing connection row alongside surviving sync state means a
            // previous epoch was torn down incompletely. Its client and server
            // sequences belong to a dead stream and would collide with the
            // fresh one, so the leftovers must go before the counters restart.
            // Tombstones stay: they record entity-level deletions that remain
            // true across epochs and carry no stream-unique constraints.
            transaction
                .execute_batch(
                    "DELETE FROM sync_outbox;\
                     DELETE FROM sync_blocked_operations;\
                     DELETE FROM sync_received_operations;\
                     DELETE FROM sync_document_heads;\
                     DELETE FROM sync_entity_heads;\
                     DELETE FROM sync_dangling_references;",
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "INSERT INTO sync_connection(\
                        singleton, workspace_id, device_id, connected_at, \
                        observed_server_sequence, next_client_sequence\
                     ) VALUES (1, ?1, ?2, ?3, ?4, 1)",
                    params![
                        requested.workspace_id,
                        requested.device_id,
                        requested.connected_at,
                        sql_sequence(requested.observed_server_sequence)?
                    ],
                )
                .map_err(backend)?;
            let initial_operations = initial_sync_operations(read_snapshot(&transaction)?)
                .map_err(|error| match error {
                    InitialSyncError::InvalidMathMacros(error) => json_backend(error),
                    error => StorageError::Backend(error.to_string()),
                })?;
            enqueue_sync_operations(&transaction, &initial_operations)?;
            mark_database_views_replicated(&transaction)?;
            crate::calendar::hold_every_row(&transaction)?;
        }
        crate::calendar::replicate_held_calendars(&transaction)?;
        let connected = read_active_connection(&transaction)?
            .ok_or_else(|| StorageError::Backend("sync connection was not persisted".into()))?;
        transaction.commit().map_err(backend)?;
        Ok(connected)
    }

    fn disconnect_sync(&self, disconnected_at: i64) -> Result<(), StorageError> {
        if disconnected_at < 0 {
            return Err(StorageError::InvalidOperation(
                "sync disconnect time must be non-negative".into(),
            ));
        }
        let connection = self.lock()?;
        let changed = connection
            .execute(
                "UPDATE sync_connection SET disconnected_at = ?1 \
                 WHERE singleton = 1 AND disconnected_at IS NULL AND connected_at <= ?1",
                [disconnected_at],
            )
            .map_err(backend)?;
        if changed != 1 {
            return Err(StorageError::NotFound("active sync connection".into()));
        }
        Ok(())
    }

    fn claim_sync_operations(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
        limit: usize,
    ) -> Result<Option<PendingSyncBatch>, StorageError> {
        require_worker(worker_id)?;
        if now_ms < 0
            || lease_ms <= 0
            || !(1..=skriuw_domain::MAX_SYNC_BATCH_OPERATIONS).contains(&limit)
        {
            return Err(StorageError::InvalidOperation(
                "sync claim requires valid time, lease, and batch limit".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let Some(active) = read_active_connection(&transaction)? else {
            transaction.commit().map_err(backend)?;
            return Ok(None);
        };
        let lease_expired_before = now_ms.saturating_sub(lease_ms);
        let rows = read_outbox_rows(&transaction, limit)?;
        let mut selected = Vec::new();
        let mut previous_sequence = None;
        for row in rows {
            let available = row.next_attempt_at <= now_ms
                && row
                    .claimed_at
                    .is_none_or(|claimed_at| claimed_at <= lease_expired_before);
            if !available
                || previous_sequence.is_some_and(|previous| row.client_sequence != previous + 1)
            {
                break;
            }
            let candidate = ClientSyncOperation {
                operation_id: row.operation_id.clone(),
                client_sequence: row.client_sequence,
                base_server_sequence: row.base_server_sequence,
                payload: SyncOperationPayload::inline(row.operation.clone()),
            };
            // An operation above the inline ceiling becomes a small manifest
            // once the transport externalizes it, so it travels alone rather
            // than being measured against the inline batch bounds.
            if candidate.exceeds_inline_ceiling() {
                candidate
                    .validate_queued(WORKSPACE_SYNC_PROTOCOL_VERSION)
                    .map_err(sync_validation)?;
                if selected.is_empty() {
                    selected.push(candidate);
                }
                break;
            }
            let mut prospective = selected.clone();
            prospective.push(candidate.clone());
            let prospective =
                skriuw_domain::SyncPushRequest::v1(active.device_id.clone(), prospective);
            prospective.validate_queued().map_err(sync_validation)?;
            if prospective.exceeds_batch_ceiling() {
                if !selected.is_empty() {
                    break;
                }
                return Err(sync_validation(SyncValidationError::BatchTooLarge {
                    maximum: skriuw_domain::MAX_SYNC_BATCH_BYTES,
                }));
            }
            previous_sequence = Some(row.client_sequence);
            selected.push(candidate);
        }
        if selected.is_empty() {
            transaction.commit().map_err(backend)?;
            return Ok(None);
        }
        for operation in &selected {
            transaction
                .execute(
                    "UPDATE sync_outbox SET claimed_by = ?2, claimed_at = ?3, \
                     attempts = attempts + 1, last_error = NULL WHERE operation_id = ?1",
                    params![operation.operation_id, worker_id, now_ms],
                )
                .map_err(backend)?;
        }
        let request = skriuw_domain::SyncPushRequest::v1(active.device_id, selected);
        request.validate_queued().map_err(sync_validation)?;
        transaction.commit().map_err(backend)?;
        Ok(Some(PendingSyncBatch {
            workspace_id: active.workspace_id,
            request,
        }))
    }

    fn acknowledge_sync_operations(
        &self,
        worker_id: &str,
        accepted: &[skriuw_domain::SyncAcceptedOperation],
    ) -> Result<(), StorageError> {
        require_worker(worker_id)?;
        if accepted.is_empty() {
            return Err(StorageError::InvalidOperation(
                "sync acknowledgement cannot be empty".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let connection_identity = read_connection(&transaction)?.ok_or_else(|| {
            StorageError::InvalidOperation("sync acknowledgement requires a connection".into())
        })?;
        let claimed = claimed_operation_keys(&transaction, worker_id)?;
        if claimed.iter().any(|(operation_id, client_sequence)| {
            !accepted.iter().any(|item| {
                &item.operation_id == operation_id && &item.client_sequence == client_sequence
            })
        }) {
            return Err(StorageError::InvalidOperation(
                "sync acknowledgement must match the complete claimed batch".into(),
            ));
        }
        let mut previous_server_sequence = None;
        let mut operation_ids = std::collections::BTreeSet::new();
        let acknowledged_at = transaction
            .query_row(
                "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER)",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(backend)?;
        for item in accepted {
            validate_sync_identifier("sync operation id", &item.operation_id)
                .map_err(sync_validation)?;
            validate_sync_sequence("client sequence", item.client_sequence, false)
                .map_err(sync_validation)?;
            validate_sync_sequence("server sequence", item.server_sequence, false)
                .map_err(sync_validation)?;
            if previous_server_sequence.is_some_and(|previous| item.server_sequence <= previous) {
                return Err(StorageError::InvalidOperation(
                    "sync acknowledgement server sequences must be ordered".into(),
                ));
            }
            previous_server_sequence = Some(item.server_sequence);
            if !operation_ids.insert(item.operation_id.as_str()) {
                return Err(StorageError::InvalidOperation(
                    "sync acknowledgement contains a duplicate operation id".into(),
                ));
            }

            if claimed.iter().any(|(operation_id, client_sequence)| {
                operation_id == &item.operation_id && client_sequence == &item.client_sequence
            }) {
                let outbox = outbox_operation(&transaction, &item.operation_id)?
                    .ok_or_else(|| StorageError::NotFound(item.operation_id.clone()))?;
                // The log now carries this write, so it becomes part of this
                // device's incorporated history without waiting for the echo
                // to arrive back through a pull.
                let head_target = written_note(&outbox.operation.operation).map(str::to_owned);
                advance_entity_heads(
                    &transaction,
                    &outbox.operation.operation,
                    item.server_sequence,
                )?;
                let replicated = ReplicatedWorkspaceOperation {
                    operation_id: item.operation_id.clone(),
                    device_id: connection_identity.device_id.clone(),
                    client_sequence: item.client_sequence,
                    base_server_sequence: outbox.base_server_sequence,
                    server_sequence: item.server_sequence,
                    payload: SyncOperationPayload::inline(outbox.operation),
                };
                let operation_json = serde_json::to_string(replicated_envelope(&replicated)?)
                    .map_err(json_backend)?;
                if let Some(existing) = received_operation(&transaction, &item.operation_id)? {
                    require_matching_received(&replicated, &operation_json, &existing)?;
                    if existing.outcome != "local_echo" {
                        return Err(StorageError::InvalidOperation(
                            "acknowledged local operation has a non-echo outcome".into(),
                        ));
                    }
                } else {
                    insert_received_operation(
                        &transaction,
                        &replicated,
                        &operation_json,
                        ReceivedOutcome::LocalEcho,
                        acknowledged_at,
                    )?;
                }
                let changed = transaction
                    .execute(
                        "DELETE FROM sync_outbox WHERE operation_id = ?1 AND client_sequence = ?2 \
                         AND claimed_by = ?3",
                        params![
                            item.operation_id,
                            sql_sequence(item.client_sequence)?,
                            worker_id
                        ],
                    )
                    .map_err(backend)?;
                if changed != 1 {
                    return Err(StorageError::NotFound(item.operation_id.clone()));
                }
                if let Some(note_id) = head_target {
                    advance_document_head_for_note(&transaction, &note_id, item.server_sequence)?;
                }
            } else {
                let existing = received_operation(&transaction, &item.operation_id)?
                    .ok_or_else(|| StorageError::NotFound(item.operation_id.clone()))?;
                if existing.device_id != connection_identity.device_id
                    || existing.client_sequence != item.client_sequence
                    || existing.server_sequence != item.server_sequence
                    || existing.outcome != "local_echo"
                {
                    return Err(StorageError::InvalidOperation(
                        "sync acknowledgement does not match a local echo".into(),
                    ));
                }
            }
        }
        let mut acknowledged_cursor = connection_identity.observed_server_sequence;
        for item in accepted {
            if item.server_sequence == acknowledged_cursor.saturating_add(1) {
                acknowledged_cursor = item.server_sequence;
            } else {
                break;
            }
        }
        transaction
            .execute(
                "UPDATE sync_connection SET observed_server_sequence = ?1 WHERE singleton = 1",
                [sql_sequence(acknowledged_cursor)?],
            )
            .map_err(backend)?;
        prune_entity_heads(&transaction, acknowledged_cursor)?;
        transaction.commit().map_err(backend)
    }

    fn release_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError> {
        require_worker(worker_id)?;
        if operation_ids.is_empty() || retry_at_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "sync retry requires operations and a non-negative retry time".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let claimed = claimed_operation_keys(&transaction, worker_id)?;
        if claimed.len() != operation_ids.len()
            || claimed
                .iter()
                .zip(operation_ids)
                .any(|((claimed_id, _), operation_id)| claimed_id != operation_id)
        {
            return Err(StorageError::InvalidOperation(
                "sync retry must match the complete claimed batch".into(),
            ));
        }
        let diagnostic = diagnostic.to_string();
        for operation_id in operation_ids {
            validate_sync_identifier("sync operation id", operation_id).map_err(sync_validation)?;
            let changed = transaction
                .execute(
                    "UPDATE sync_outbox SET claimed_by = NULL, claimed_at = NULL, \
                     next_attempt_at = ?3, last_error = ?4 \
                     WHERE operation_id = ?1 AND claimed_by = ?2",
                    params![operation_id, worker_id, retry_at_ms, diagnostic],
                )
                .map_err(backend)?;
            if changed != 1 {
                return Err(StorageError::NotFound(operation_id.clone()));
            }
        }
        transaction.commit().map_err(backend)
    }

    fn release_sync_claims_before(
        &self,
        worker_id: &str,
        claimed_before_ms: i64,
    ) -> Result<usize, StorageError> {
        require_worker(worker_id)?;
        let connection = self.lock()?;
        connection
            .execute(
                "UPDATE sync_outbox SET claimed_by = NULL, claimed_at = NULL \
                 WHERE claimed_by = ?1 AND claimed_at < ?2",
                params![worker_id, claimed_before_ms],
            )
            .map_err(backend)
    }

    fn blocked_sync_operations(&self) -> Result<Vec<BlockedSyncOperation>, StorageError> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT id, operation_type, reason_code, created_at \
                 FROM sync_blocked_operations WHERE resolved_at IS NULL \
                 ORDER BY created_at, id",
            )
            .map_err(backend)?;
        statement
            .query_map([], |row| {
                Ok(BlockedSyncOperation {
                    id: row.get(0)?,
                    operation_type: row.get(1)?,
                    reason_code: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)
    }

    fn block_claimed_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        reason_code: &str,
    ) -> Result<(), StorageError> {
        require_worker(worker_id)?;
        if operation_ids.is_empty() {
            return Err(StorageError::InvalidOperation(
                "sync block requires at least one operation".into(),
            ));
        }
        let reason = BlockedSyncReason::from_code(reason_code).ok_or_else(|| {
            StorageError::InvalidOperation(format!("unknown sync block reason {reason_code}"))
        })?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let claimed = claimed_operation_keys(&transaction, worker_id)?;
        let most_attempts = transaction
            .query_row(
                "SELECT COALESCE(MAX(attempts), 0) FROM sync_outbox WHERE claimed_by = ?1",
                [worker_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(backend)?;
        if blocking_requires_release(reason, most_attempts) {
            return Err(StorageError::ReleaseRequired(
                "a row in the claimed batch was pushed before and may be server-visible; \
                 renumbering it could collide with an accepted client sequence"
                    .into(),
            ));
        }
        let mut blocked_ids = std::collections::BTreeSet::new();
        for operation_id in operation_ids {
            validate_sync_identifier("sync operation id", operation_id).map_err(sync_validation)?;
            if !claimed.iter().any(|(id, _)| id == operation_id) {
                return Err(StorageError::InvalidOperation(format!(
                    "operation {operation_id} is not part of the claimed batch"
                )));
            }
            if !blocked_ids.insert(operation_id.as_str()) {
                return Err(StorageError::InvalidOperation(format!(
                    "operation {operation_id} is listed twice"
                )));
            }
        }
        let created_at = transaction
            .query_row(
                "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER)",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(backend)?;
        let resequence_start = transaction
            .query_row("SELECT MIN(client_sequence) FROM sync_outbox", [], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .map_err(backend)?
            .ok_or_else(|| StorageError::Backend("claimed batch has no pending rows".into()))?;
        for operation_id in operation_ids {
            let outbox = outbox_operation(&transaction, operation_id)?
                .ok_or_else(|| StorageError::NotFound(operation_id.clone()))?;
            let operation_type = outbox.operation.operation.sync_policy().operation_type;
            insert_blocked_operation(
                &transaction,
                &outbox.operation,
                operation_type,
                reason,
                created_at,
            )?;
            transaction
                .execute(
                    "DELETE FROM sync_outbox WHERE operation_id = ?1",
                    [operation_id],
                )
                .map_err(backend)?;
        }
        transaction
            .execute(
                "UPDATE sync_outbox SET claimed_by = NULL, claimed_at = NULL \
                 WHERE claimed_by = ?1",
                [worker_id],
            )
            .map_err(backend)?;
        resequence_outbox(&transaction, resequence_start)?;
        transaction.commit().map_err(backend)
    }

    fn has_pending_sync_operations(&self) -> Result<bool, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sync_outbox) \
                 OR EXISTS(SELECT 1 FROM sync_blocked_operations WHERE resolved_at IS NULL)",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(backend)
    }

    fn next_sync_attempt_at(&self) -> Result<Option<i64>, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                "SELECT MIN(next_attempt_at) FROM sync_outbox WHERE claimed_by IS NULL",
                [],
                |row| row.get::<_, Option<i64>>(0),
            )
            .map_err(backend)
    }

    fn earliest_sync_claim_at(&self) -> Result<Option<i64>, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                "SELECT MIN(claimed_at) FROM sync_outbox WHERE claimed_by IS NOT NULL",
                [],
                |row| row.get::<_, Option<i64>>(0),
            )
            .map_err(backend)
    }

    fn reset_sync_retry_times(&self, now_ms: i64) -> Result<usize, StorageError> {
        if now_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "sync retry reset requires a non-negative time".into(),
            ));
        }
        let connection = self.lock()?;
        connection
            .execute(
                "UPDATE sync_outbox SET next_attempt_at = 0 \
                 WHERE claimed_by IS NULL AND next_attempt_at > ?1",
                [now_ms],
            )
            .map_err(backend)
    }

    fn requeue_blocked_sync_operations_with_assets(
        &self,
        now_ms: i64,
        asset_available: &dyn Fn(&str, &str) -> bool,
    ) -> Result<usize, StorageError> {
        if now_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "sync requeue requires a non-negative time".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        if read_active_connection(&transaction)?.is_none() {
            return Ok(0);
        }
        let rows = unresolved_blocked_rows(
            &transaction,
            Some(BlockedSyncReason::AssetContentMissing.code()),
        )?;
        let mut requeued = 0;
        for row in rows {
            let available = row
                .envelope
                .operation
                .required_asset_content()
                .is_some_and(|required| asset_available(required.content_hash, required.mime_type));
            if !available {
                continue;
            }
            requeue_blocked_row(&transaction, &row, now_ms)?;
            requeued += 1;
        }
        if requeued > 0 {
            transaction.commit().map_err(backend)?;
        }
        Ok(requeued)
    }

    fn apply_remote_operations(
        &self,
        operations: &[ReplicatedWorkspaceOperation],
        received_at: i64,
    ) -> Result<Vec<RemoteSyncApplyOutcome>, StorageError> {
        if operations.is_empty() || received_at < 0 {
            return Err(StorageError::InvalidOperation(
                "remote sync apply requires operations and a non-negative receive time".into(),
            ));
        }
        for operation in operations {
            operation
                .validate(WORKSPACE_SYNC_PROTOCOL_VERSION)
                .map_err(sync_validation)?;
            if operation.payload.unreadable().is_none() {
                replicated_envelope(operation)?;
            }
        }

        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let active = read_active_connection(&transaction)?.ok_or_else(|| {
            StorageError::InvalidOperation(
                "remote operations require an active sync connection".into(),
            )
        })?;
        let mut cursor = active.observed_server_sequence;
        let mut outcomes = Vec::with_capacity(operations.len());
        let mut holds_deferred = has_deferred_operations(&transaction)?;

        for operation in operations {
            let unreadable = operation.payload.unreadable();
            let operation_json = match unreadable {
                Some(unreadable) => serde_json::to_string(&unreadable.raw).map_err(json_backend)?,
                None => {
                    serde_json::to_string(replicated_envelope(operation)?).map_err(json_backend)?
                }
            };
            let expected_sequence = cursor.checked_add(1).ok_or_else(|| {
                StorageError::InvalidOperation("sync server sequence exhausted".into())
            })?;
            if operation.server_sequence > expected_sequence {
                return Err(StorageError::InvalidOperation(format!(
                    "expected server sequence {expected_sequence}, received {}",
                    operation.server_sequence
                )));
            }

            if let Some(existing) = received_operation(&transaction, &operation.operation_id)? {
                require_matching_received(operation, &operation_json, &existing)?;
                if operation.server_sequence == expected_sequence {
                    cursor = operation.server_sequence;
                } else if operation.server_sequence > cursor {
                    return Err(StorageError::InvalidOperation(
                        "received operation is ahead of the pull cursor".into(),
                    ));
                }
                outcomes.push(RemoteSyncApplyOutcome::Duplicate);
                continue;
            }

            if operation.server_sequence <= cursor {
                return Err(StorageError::InvalidOperation(format!(
                    "server sequence {} has no matching received operation",
                    operation.server_sequence
                )));
            }
            if operation_id_at_server_sequence(&transaction, operation.server_sequence)?.is_some() {
                return Err(StorageError::InvalidOperation(format!(
                    "server sequence {} is already assigned",
                    operation.server_sequence
                )));
            }
            if let Some(unreadable) = unreadable {
                insert_received_operation(
                    &transaction,
                    operation,
                    &operation_json,
                    ReceivedOutcome::Deferred {
                        reason: unreadable.cause.reason_code(),
                    },
                    received_at,
                )?;
                holds_deferred = true;
                cursor = operation.server_sequence;
                outcomes.push(RemoteSyncApplyOutcome::Deferred);
                continue;
            }
            let envelope = replicated_envelope(operation)?;

            if let Some(outbox) = outbox_operation(&transaction, &operation.operation_id)? {
                let echoes = operation.client_sequence == outbox.client_sequence
                    && operation.base_server_sequence == outbox.base_server_sequence
                    && operation_json
                        == serde_json::to_string(&outbox.operation).map_err(json_backend)?;
                if operation.device_id != active.device_id || !(echoes || active.restored) {
                    return Err(StorageError::InvalidOperation(format!(
                        "local operation {} returned with conflicting content",
                        operation.operation_id
                    )));
                }
                transaction
                    .execute(
                        "DELETE FROM sync_outbox WHERE operation_id = ?1",
                        [&operation.operation_id],
                    )
                    .map_err(backend)?;
                if echoes {
                    insert_received_operation(
                        &transaction,
                        operation,
                        &operation_json,
                        ReceivedOutcome::LocalEcho,
                        received_at,
                    )?;
                    advance_document_head(
                        &transaction,
                        &envelope.operation,
                        operation.server_sequence,
                    )?;
                    cursor = operation.server_sequence;
                    outcomes.push(RemoteSyncApplyOutcome::LocalEcho);
                    continue;
                }
            }

            if operation.device_id == active.device_id
                && operation.server_sequence <= active.rehydrated_through
            {
                return Err(StorageError::InvalidOperation(format!(
                    "local echo {} has no matching outbound operation",
                    operation.operation_id
                )));
            }

            let outcome = apply_known_remote(
                &transaction,
                operation,
                envelope,
                &operation_json,
                received_at,
                &active.device_id,
                holds_deferred,
            )?;
            cursor = operation.server_sequence;
            outcomes.push(outcome);
        }

        transaction
            .execute(
                "UPDATE sync_connection SET observed_server_sequence = ?1 \
                 WHERE singleton = 1 AND disconnected_at IS NULL",
                [sql_sequence(cursor)?],
            )
            .map_err(backend)?;
        prune_entity_heads(&transaction, cursor)?;
        transaction.commit().map_err(backend)?;
        Ok(outcomes)
    }

    fn record_peer_capability(
        &self,
        lowest_peer: Option<u16>,
        worker_contract: Option<u16>,
        now_ms: i64,
    ) -> Result<bool, StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let before = read_capability_row(&transaction)?;
        transaction
            .execute(
                "UPDATE sync_connection SET lowest_peer_capability = ?1, \
                 peer_capability_at = ?2, worker_contract = ?3 \
                 WHERE singleton = 1 AND disconnected_at IS NULL",
                params![lowest_peer, lowest_peer.map(|_| now_ms), worker_contract],
            )
            .map_err(backend)?;
        crate::calendar::replicate_held_calendars(&transaction)?;
        transaction.commit().map_err(backend)?;
        Ok(before.lowest_peer != lowest_peer || before.worker_contract != worker_contract)
    }

    fn accept_older_device_pause(&self, now_ms: i64) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        transaction
            .execute(
                "UPDATE sync_connection SET peer_pause_accepted_at = ?1 \
                 WHERE singleton = 1 AND disconnected_at IS NULL",
                [now_ms],
            )
            .map_err(backend)?;
        crate::calendar::replicate_held_calendars(&transaction)?;
        transaction.commit().map_err(backend)
    }

    fn sync_capability(&self) -> Result<SyncCapabilityView, StorageError> {
        let connection = self.lock()?;
        read_sync_capability(&connection)
    }

    fn deferred_operation_count(&self) -> Result<u32, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                "SELECT COUNT(*) FROM sync_received_operations WHERE outcome = 'deferred'",
                [],
                |row| row.get(0),
            )
            .map_err(backend)
    }

    fn replay_deferred_operations(
        &self,
        received_at: i64,
    ) -> Result<Vec<(WorkspaceOperation, RemoteSyncApplyOutcome)>, StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let Some(active) = read_active_connection(&transaction)? else {
            return Ok(Vec::new());
        };
        let replayed = replay_deferred(&transaction, &active.device_id, received_at)?;
        transaction.commit().map_err(backend)?;
        Ok(replayed)
    }

    fn finish_restore(&self, server_last: Option<u64>) -> Result<bool, StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let active = read_active_connection(&transaction)?.ok_or_else(|| {
            StorageError::InvalidOperation(
                "finishing a restore requires an active sync connection".into(),
            )
        })?;
        let finished = finish_restore(&transaction, &active.device_id, server_last)?;
        transaction.commit().map_err(backend)?;
        Ok(finished)
    }

    fn park_restored_outbox(&self, now_ms: i64) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        park_restored_outbox(&transaction, now_ms)?;
        transaction.commit().map_err(backend)
    }

    fn sync_tombstones(&self) -> Result<Vec<SyncTombstone>, StorageError> {
        let connection = self.lock()?;
        let mut statement = connection
            .prepare(
                "SELECT entity_kind, entity_id, scope_id, root_id, operation_id, \
                 server_sequence, created_at FROM sync_tombstones \
                 ORDER BY entity_kind, entity_id, scope_id",
            )
            .map_err(backend)?;
        statement
            .query_map([], |row| {
                let server_sequence = row
                    .get::<_, Option<i64>>(5)?
                    .map(|value| {
                        u64::try_from(value).map_err(|error| {
                            rusqlite::Error::FromSqlConversionFailure(
                                5,
                                rusqlite::types::Type::Integer,
                                Box::new(error),
                            )
                        })
                    })
                    .transpose()?;
                Ok(SyncTombstone {
                    entity_kind: row.get(0)?,
                    entity_id: row.get(1)?,
                    scope_id: row.get(2)?,
                    root_id: row.get(3)?,
                    operation_id: row.get(4)?,
                    server_sequence,
                    created_at: row.get(6)?,
                })
            })
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)
    }

    fn hydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError> {
        archive
            .validate_for(skriuw_domain::ArchiveUse::Checkpoint)
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        validate_sync_sequence(
            "checkpoint server sequence",
            checkpoint_server_sequence,
            true,
        )
        .map_err(sync_validation)?;

        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let active = read_active_connection(&transaction)?.ok_or_else(|| {
            StorageError::InvalidOperation(
                "checkpoint hydration requires an active sync connection".into(),
            )
        })?;
        require_hydration_precondition(&transaction, &active)?;
        let summary = replace_workspace_in_transaction(&transaction, archive, true)?;
        transaction
            .execute(
                "UPDATE sync_connection SET observed_server_sequence = ?1 WHERE singleton = 1",
                params![sql_sequence(checkpoint_server_sequence)?],
            )
            .map_err(backend)?;
        record_archive_version(&transaction, archive)?;
        transaction.commit().map_err(backend)?;
        Ok(summary)
    }

    fn rehydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError> {
        archive
            .validate_for(skriuw_domain::ArchiveUse::Checkpoint)
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        validate_sync_sequence(
            "checkpoint server sequence",
            checkpoint_server_sequence,
            false,
        )
        .map_err(sync_validation)?;

        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        read_active_connection(&transaction)?.ok_or_else(|| {
            StorageError::InvalidOperation(
                "checkpoint rehydration requires an active sync connection".into(),
            )
        })?;
        if outbox_row_count(&transaction)? > 0 {
            return Err(StorageError::InvalidOperation(
                "checkpoint rehydration cannot discard pending local operations".into(),
            ));
        }
        let carried_history = read_history_rows(&transaction)?;
        let carried_cache = read_history_cache_rows(&transaction)?;
        let mut summary = replace_workspace_in_transaction(&transaction, archive, true)?;
        record_archive_version(&transaction, archive)?;
        let archive_revisions = archive
            .documents
            .iter()
            .map(|document| (document.note_id.as_str(), document.revision))
            .collect::<BTreeMap<_, _>>();
        summary.history_items +=
            carry_history_rows(&transaction, &carried_history, &archive_revisions)?;
        for row in carried_cache
            .iter()
            .filter(|row| archive_revisions.contains_key(row.note_id.as_str()))
        {
            transaction
                .execute(
                    "INSERT INTO history_cache(\
                         note_id, version_id, created_at, summary, additions, deletions, word_count\
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        row.note_id,
                        row.version_id,
                        row.created_at,
                        row.summary,
                        row.additions,
                        row.deletions,
                        row.word_count
                    ],
                )
                .map_err(backend)?;
        }
        transaction
            .execute(
                "UPDATE sync_connection SET observed_server_sequence = ?1, \
                 rehydrated_through = ?1 WHERE singleton = 1",
                params![sql_sequence(checkpoint_server_sequence)?],
            )
            .map_err(backend)?;
        transaction.commit().map_err(backend)?;
        Ok(summary)
    }
}

/// Hydration replaces canonical state wholesale, so it is only legal while
/// this device has contributed nothing the server or the log could know about.
fn require_hydration_precondition(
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

fn outbox_row_count(transaction: &Transaction<'_>) -> Result<i64, StorageError> {
    transaction
        .query_row("SELECT COUNT(*) FROM sync_outbox", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(backend)
}

fn unresolved_blocked_count(transaction: &Transaction<'_>) -> Result<i64, StorageError> {
    transaction
        .query_row(
            "SELECT COUNT(*) FROM sync_blocked_operations WHERE resolved_at IS NULL",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(backend)
}

struct HistoryRow {
    id: String,
    note_id: String,
    revision: i64,
    markdown: String,
    created_at: i64,
    claimed_by: Option<String>,
    claimed_at: Option<i64>,
    attempts: i64,
    last_error: Option<String>,
    next_attempt_at: i64,
    provenance: String,
}

fn read_history_rows(transaction: &Transaction<'_>) -> Result<Vec<HistoryRow>, StorageError> {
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
fn carry_history_rows(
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

struct HistoryCacheRow {
    note_id: String,
    version_id: String,
    created_at: i64,
    summary: String,
    additions: Option<i64>,
    deletions: Option<i64>,
    word_count: Option<i64>,
}

fn read_history_cache_rows(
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

fn validate_connection(connection: &NewSyncConnection) -> Result<(), StorageError> {
    validate_sync_identifier("sync workspace id", &connection.workspace_id)
        .map_err(sync_validation)?;
    validate_sync_identifier("sync device id", &connection.device_id).map_err(sync_validation)?;
    validate_sync_sequence(
        "observed server sequence",
        connection.observed_server_sequence,
        true,
    )
    .map_err(sync_validation)?;
    if connection.connected_at < 0 {
        return Err(StorageError::InvalidOperation(
            "sync connection time must be non-negative".into(),
        ));
    }
    Ok(())
}

fn read_active_connection(
    connection: &rusqlite::Connection,
) -> Result<Option<SyncConnection>, StorageError> {
    connection
        .query_row(
            "SELECT workspace_id, device_id, connected_at, observed_server_sequence, \
             next_client_sequence, rehydrated_through, restored, archive_incomplete FROM sync_connection \
             WHERE singleton = 1 AND disconnected_at IS NULL",
            [],
            read_connection_row,
        )
        .optional()
        .map_err(backend)
}

fn read_connection(
    connection: &rusqlite::Connection,
) -> Result<Option<SyncConnection>, StorageError> {
    connection
        .query_row(
            "SELECT workspace_id, device_id, connected_at, observed_server_sequence, \
             next_client_sequence, rehydrated_through, restored, archive_incomplete FROM sync_connection WHERE singleton = 1",
            [],
            read_connection_row,
        )
        .optional()
        .map_err(backend)
}

fn read_connection_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SyncConnection> {
    Ok(SyncConnection {
        workspace_id: row.get(0)?,
        device_id: row.get(1)?,
        connected_at: row.get(2)?,
        observed_server_sequence: row_sequence(row, 3)?,
        next_client_sequence: row_sequence(row, 4)?,
        rehydrated_through: row_sequence(row, 5)?,
        restored: row.get(6)?,
        archive_incomplete: row.get(7)?,
    })
}

fn read_outbox_rows(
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
fn resequence_outbox(transaction: &Transaction<'_>, start: i64) -> Result<(), StorageError> {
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

fn claimed_operation_keys(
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

fn outbox_operation(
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

fn received_operation(
    transaction: &Transaction<'_>,
    operation_id: &str,
) -> Result<Option<ReceivedOperationRow>, StorageError> {
    transaction
        .query_row(
            "SELECT device_id, client_sequence, base_server_sequence, server_sequence, \
             operation_json, outcome FROM sync_received_operations WHERE operation_id = ?1",
            [operation_id],
            |row| {
                Ok(ReceivedOperationRow {
                    device_id: row.get(0)?,
                    client_sequence: row_sequence(row, 1)?,
                    base_server_sequence: row_sequence(row, 2)?,
                    server_sequence: row_sequence(row, 3)?,
                    operation_json: row.get(4)?,
                    outcome: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(backend)
}

fn operation_id_at_server_sequence(
    transaction: &Transaction<'_>,
    server_sequence: u64,
) -> Result<Option<String>, StorageError> {
    transaction
        .query_row(
            "SELECT operation_id FROM sync_received_operations WHERE server_sequence = ?1",
            [sql_sequence(server_sequence)?],
            |row| row.get(0),
        )
        .optional()
        .map_err(backend)
}

fn require_matching_received(
    operation: &ReplicatedWorkspaceOperation,
    operation_json: &str,
    existing: &ReceivedOperationRow,
) -> Result<(), StorageError> {
    if existing.device_id != operation.device_id
        || existing.client_sequence != operation.client_sequence
        || existing.base_server_sequence != operation.base_server_sequence
        || existing.server_sequence != operation.server_sequence
        || existing.operation_json != operation_json
        || !matches!(
            existing.outcome.as_str(),
            "applied" | "local_echo" | "superseded" | "no_op" | "deferred"
        )
    {
        return Err(StorageError::InvalidOperation(format!(
            "received operation {} was reused with conflicting content",
            operation.operation_id
        )));
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum ReceivedOutcome<'a> {
    Applied,
    LocalEcho,
    NoOp,
    Superseded {
        reason: SyncConflictReason,
        detail: Option<&'a str>,
    },
    Deferred {
        reason: &'static str,
    },
}

fn insert_received_operation(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
    operation_json: &str,
    outcome: ReceivedOutcome<'_>,
    received_at: i64,
) -> Result<(), StorageError> {
    let (outcome, reason, detail) = match outcome {
        ReceivedOutcome::Applied => ("applied", None, None),
        ReceivedOutcome::LocalEcho => ("local_echo", None, None),
        ReceivedOutcome::NoOp => ("no_op", None, None),
        ReceivedOutcome::Superseded { reason, detail } => {
            ("superseded", Some(reason.code()), detail)
        }
        ReceivedOutcome::Deferred { reason } => ("deferred", Some(reason), None),
    };
    transaction
        .execute(
            "INSERT INTO sync_received_operations(\
                operation_id, device_id, client_sequence, base_server_sequence, \
                server_sequence, operation_json, outcome, reason, detail, received_at\
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                operation.operation_id,
                operation.device_id,
                sql_sequence(operation.client_sequence)?,
                sql_sequence(operation.base_server_sequence)?,
                sql_sequence(operation.server_sequence)?,
                operation_json,
                outcome,
                reason,
                detail,
                received_at
            ],
        )
        .map_err(backend)?;
    Ok(())
}

fn remote_apply_error_kind(error: &StorageError) -> RemoteApplyErrorKind {
    match error {
        StorageError::RevisionConflict { .. } => RemoteApplyErrorKind::RevisionConflict,
        StorageError::NotFound(_) => RemoteApplyErrorKind::NotFound,
        StorageError::AlreadyExists(_) => RemoteApplyErrorKind::AlreadyExists,
        StorageError::Backend(_) | StorageError::Busy(_) => RemoteApplyErrorKind::Transient,
        StorageError::InvalidOperation(_)
        | StorageError::UnsupportedProtocol(_)
        | StorageError::ReleaseRequired(_) => RemoteApplyErrorKind::Rejected,
    }
}

/// Record an operation this device did not take and apply the document
/// effects `superseded_document_plan` decides for it.
/// Applies one readable remote operation whose sequence and echo checks have
/// passed. A live pull and the replay of deferred operations share it, so a
/// replayed operation meets exactly the rules it would have met on arrival.
fn apply_known_remote(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
    envelope: &WorkspaceOperationEnvelope,
    operation_json: &str,
    received_at: i64,
    active_device_id: &str,
    holds_deferred: bool,
) -> Result<RemoteSyncApplyOutcome, StorageError> {
    let mut outcome: Option<RemoteSyncApplyOutcome>;
    let promotes = matches!(
        envelope.operation,
        WorkspaceOperation::PromoteChecklistTask { .. }
    );
    let mut carried = CarriedBody::Absent;
    if promotes {
        carried = apply_carried_document(
            transaction,
            &envelope.operation,
            operation.server_sequence,
            received_at,
        )?;
    }
    let record =
        task_record_half(&envelope.operation, carried.landed()).map(WorkspaceOperationEnvelope::v1);
    let envelope = record.as_ref().unwrap_or(envelope);
    let mut secondary = None;

    let reconcile_state =
        remote_target_state(transaction, &envelope.operation, operation.server_sequence)?;
    match reconcile_remote_operation(&envelope.operation, &reconcile_state) {
        RemoteOperationDecision::ProtocolInvalid { operation_type } => {
            return Err(StorageError::InvalidOperation(format!(
                "operation {operation_type} cannot appear in the replicated sync log"
            )));
        }
        RemoteOperationDecision::AlreadyApplied => {
            insert_received_operation(
                transaction,
                operation,
                operation_json,
                ReceivedOutcome::NoOp,
                received_at,
            )?;
            advance_document_head(transaction, &envelope.operation, operation.server_sequence)?;
            outcome = Some(RemoteSyncApplyOutcome::NoOp);
        }
        RemoteOperationDecision::Superseded {
            reason: SyncConflictReason::MissingDependency,
        } if holds_deferred => {
            defer_behind(transaction, operation, operation_json, received_at)?;
            return Ok(RemoteSyncApplyOutcome::Deferred);
        }
        RemoteOperationDecision::Superseded { reason } => {
            record_superseded(
                transaction,
                operation,
                operation_json,
                reason,
                None,
                received_at,
            )?;
            if reason == SyncConflictReason::ConcurrentFieldEdit {
                secondary = apply_unopposed_secondary_writes(
                    transaction,
                    &envelope.operation,
                    operation.server_sequence,
                )?;
            }
            outcome = Some(RemoteSyncApplyOutcome::Superseded { reason });
        }
        RemoteOperationDecision::Apply => match apply_remote_envelope(transaction, envelope) {
            Ok(acknowledgement) => {
                backfill_tombstone_provenance(transaction, operation)?;
                reapply_outranking_secondary_writes(
                    transaction,
                    &envelope.operation,
                    active_device_id,
                    operation.server_sequence,
                )?;
                reapply_outranking_task_fields(
                    transaction,
                    &envelope.operation,
                    active_device_id,
                    operation.server_sequence,
                )?;
                insert_received_operation(
                    transaction,
                    operation,
                    operation_json,
                    ReceivedOutcome::Applied,
                    received_at,
                )?;
                advance_document_head(transaction, &envelope.operation, operation.server_sequence)?;
                outcome = Some(RemoteSyncApplyOutcome::Applied(acknowledgement));
            }
            Err(error) => {
                let RemoteApplyFailure::Supersede(reason) =
                    remote_apply_failure(&envelope.operation, remote_apply_error_kind(&error))
                else {
                    return Err(error);
                };
                if holds_deferred && reason == SyncConflictReason::MissingDependency {
                    defer_behind(transaction, operation, operation_json, received_at)?;
                    return Ok(RemoteSyncApplyOutcome::Deferred);
                }
                record_superseded(
                    transaction,
                    operation,
                    operation_json,
                    reason,
                    Some(&error),
                    received_at,
                )?;
                outcome = Some(RemoteSyncApplyOutcome::Superseded { reason });
            }
        },
    }
    if !promotes {
        carried = apply_carried_document(
            transaction,
            &replicated_envelope(operation)?.operation,
            operation.server_sequence,
            received_at,
        )?;
    }
    if let CarriedBody::Applied { note_id, .. } = &carried {
        reapply_outranking_task_records(
            transaction,
            note_id,
            active_device_id,
            operation.server_sequence,
        )?;
    }
    for acknowledgement in secondary.into_iter().chain(carried.acknowledgement()) {
        if let Some(outcome) = outcome.as_mut() {
            merge_applied(outcome, acknowledgement);
        }
    }
    outcome.ok_or_else(|| {
        StorageError::InvalidOperation(format!(
            "remote operation {} reached no outcome",
            operation.operation_id
        ))
    })
}

pub(crate) const DEFERRED_BEHIND: &str = "behind_deferred";

struct CapabilityRow {
    connected: bool,
    lowest_peer: Option<u16>,
    recorded_at: Option<i64>,
    accepted_at: Option<i64>,
    worker_contract: Option<u16>,
    latched: u16,
    archive_incomplete: Option<u16>,
}

fn read_capability_row(connection: &rusqlite::Connection) -> Result<CapabilityRow, StorageError> {
    let row = connection
        .query_row(
            "SELECT disconnected_at IS NULL, lowest_peer_capability, peer_capability_at, \
             peer_pause_accepted_at, worker_contract, latched_capability, archive_incomplete \
             FROM sync_connection WHERE singleton = 1",
            [],
            |row| {
                Ok(CapabilityRow {
                    connected: row.get(0)?,
                    lowest_peer: row.get(1)?,
                    recorded_at: row.get(2)?,
                    accepted_at: row.get(3)?,
                    worker_contract: row.get(4)?,
                    latched: row.get(5)?,
                    archive_incomplete: row.get(6)?,
                })
            },
        )
        .optional()
        .map_err(backend)?;
    Ok(row.unwrap_or(CapabilityRow {
        connected: false,
        lowest_peer: None,
        recorded_at: None,
        accepted_at: None,
        worker_contract: None,
        latched: CLIENT_SYNC_CAPABILITY,
        archive_incomplete: None,
    }))
}

/// Refuses a local calendar write that would reach the log while an older
/// device or Worker could not hold it, and latches the gate open once one is
/// written (D48).
pub(crate) fn require_calendar_gate(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    if read_sync_capability(transaction)?.new_operations != skriuw_domain::NewOperationGate::Open {
        return Err(StorageError::InvalidOperation(
            "calendar writing is locked until every device is updated".into(),
        ));
    }
    latch_capability(transaction, LOCAL_CALENDAR_CAPABILITY)
}

/// The capability projection the renderer reads at startup and after a
/// change set says it moved. A workspace that does not sync is never locked.
pub(crate) fn read_sync_capability(
    connection: &rusqlite::Connection,
) -> Result<SyncCapabilityView, StorageError> {
    let row = read_capability_row(connection)?;
    let deferred = connection
        .query_row(
            "SELECT COUNT(*) FROM sync_received_operations WHERE outcome = 'deferred'",
            [],
            |row| row.get(0),
        )
        .map_err(backend)?;
    let facts = GateFacts {
        connected: row.connected,
        worker_contract: row.worker_contract,
        lowest_peer: row.lowest_peer,
        recorded_at: row.recorded_at,
        accepted_at: row.accepted_at,
        latched: row.latched,
    };
    Ok(SyncCapabilityView {
        view_version: SYNC_CAPABILITY_VIEW_VERSION,
        own_capability: CLIENT_SYNC_CAPABILITY,
        lowest_peer_capability: row.lowest_peer,
        peer_capability_at: row.recorded_at,
        pause_accepted_at: row.accepted_at,
        deferred,
        archive_incomplete: row.archive_incomplete,
        // Storage has no clock on every target; the record is refreshed by each acknowledge.
        new_operations: new_operation_gate(
            &facts,
            LOCAL_CALENDAR_CAPABILITY,
            row.recorded_at.unwrap_or_default(),
        ),
    })
}

/// A checkpoint from a later release is held in part until this device can
/// read it whole. Set and cleared in the transaction that hydrates.
fn record_archive_version(
    transaction: &Transaction<'_>,
    archive: &WorkspaceArchive,
) -> Result<(), StorageError> {
    let incomplete = archive.is_partial().then_some(archive.archive_version);
    transaction
        .execute(
            "UPDATE sync_connection SET archive_incomplete = ?1 WHERE singleton = 1",
            [incomplete],
        )
        .map_err(backend)?;
    let level = match archive.archive_version {
        7 => LOCAL_CALENDAR_CAPABILITY,
        8 => LOCAL_CALENDAR_CAPABILITY + 1,
        _ => 1,
    };
    latch_capability(transaction, level)?;
    crate::calendar::replicate_held_calendars(transaction)
}

/// Raises the capability latch of this connection. It never falls, so a
/// workspace that holds operations of a level keeps its gate open for them
/// whatever an old device or a rolled back Worker reports later.
pub(crate) fn latch_capability(
    transaction: &Transaction<'_>,
    level: u16,
) -> Result<(), StorageError> {
    if level <= 1 {
        return Ok(());
    }
    transaction
        .execute(
            "UPDATE sync_connection SET latched_capability = MAX(latched_capability, ?1) \
             WHERE singleton = 1",
            [level],
        )
        .map_err(backend)?;
    Ok(())
}

struct DeferredRow {
    operation: ReplicatedWorkspaceOperation,
    raw: serde_json::Value,
}

fn deferred_rows(transaction: &Transaction<'_>) -> Result<Vec<DeferredRow>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT operation_id, device_id, client_sequence, base_server_sequence, \
             server_sequence, operation_json FROM sync_received_operations \
             WHERE outcome = 'deferred' ORDER BY server_sequence",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter()
        .map(|(operation_id, device_id, client, base, server, json)| {
            let raw: serde_json::Value = serde_json::from_str(&json).map_err(json_backend)?;
            let payload = match skriuw_domain::decode_envelope_value(raw.clone()) {
                Ok(skriuw_domain::DecodedEnvelope::Known(envelope)) => {
                    SyncOperationPayload::inline(*envelope)
                }
                Ok(skriuw_domain::DecodedEnvelope::Unreadable(unreadable)) => {
                    SyncOperationPayload::Unreadable(Box::new(unreadable))
                }
                Err(error) => return Err(StorageError::InvalidOperation(error.to_string())),
            };
            Ok(DeferredRow {
                operation: ReplicatedWorkspaceOperation {
                    operation_id,
                    device_id,
                    client_sequence: u64::try_from(client).unwrap_or_default(),
                    base_server_sequence: u64::try_from(base).unwrap_or_default(),
                    server_sequence: u64::try_from(server).unwrap_or_default(),
                    payload,
                },
                raw,
            })
        })
        .collect()
}

/// Whether an operation received after `server_sequence` already wrote a
/// field the replayed operation writes. Heads cannot answer this, because they
/// are pruned at the cursor.
fn written_later(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<bool, StorageError> {
    let targets = skriuw_domain::sync_write_targets(operation);
    if targets.is_empty() {
        return Ok(false);
    }
    let mut statement = transaction
        .prepare(
            "SELECT operation_json FROM sync_received_operations \
             WHERE server_sequence > ?1 AND outcome IN ('applied', 'local_echo', 'no_op')",
        )
        .map_err(backend)?;
    let later = statement
        .query_map([sql_sequence(server_sequence)?], |row| {
            row.get::<_, String>(0)
        })
        .map_err(backend)?;
    for json in later {
        let json = json.map_err(backend)?;
        let Ok(envelope) = serde_json::from_str::<WorkspaceOperationEnvelope>(&json) else {
            continue;
        };
        let overlaps = skriuw_domain::sync_write_targets(&envelope.operation)
            .iter()
            .any(|target| targets.contains(target));
        if overlaps {
            return Ok(true);
        }
    }
    Ok(false)
}

fn rewrite_received(
    transaction: &Transaction<'_>,
    operation_id: &str,
    outcome: &str,
    reason: Option<&str>,
    operation_json: &str,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "UPDATE sync_received_operations SET outcome = ?2, reason = ?3, detail = NULL, \
             operation_json = ?4 WHERE operation_id = ?1",
            params![operation_id, outcome, reason, operation_json],
        )
        .map_err(backend)?;
    Ok(())
}

/// Applies the deferred operations this build can now read, in server order,
/// with the rules they would have met on arrival. One that a later received
/// operation already overwrote is superseded, and one whose target is missing
/// behind an operation that is still unreadable keeps waiting.
fn replay_deferred(
    transaction: &Transaction<'_>,
    active_device_id: &str,
    received_at: i64,
) -> Result<Vec<(WorkspaceOperation, RemoteSyncApplyOutcome)>, StorageError> {
    let mut replayed = Vec::new();
    let mut gap = false;
    for row in deferred_rows(transaction)? {
        let operation = &row.operation;
        let Some(envelope) = operation.payload.inline_operation() else {
            gap = true;
            continue;
        };
        let operation_json = serde_json::to_string(envelope).map_err(json_backend)?;
        let valid = operation.validate(skriuw_domain::WORKSPACE_SYNC_PROTOCOL_VERSION);
        if valid.is_err() {
            rewrite_received(
                transaction,
                &operation.operation_id,
                "superseded",
                Some(SyncConflictReason::DomainConflict.code()),
                &operation_json,
            )?;
            continue;
        }
        if written_later(transaction, &envelope.operation, operation.server_sequence)? {
            rewrite_received(
                transaction,
                &operation.operation_id,
                "superseded",
                Some(SyncConflictReason::ConcurrentFieldEdit.code()),
                &operation_json,
            )?;
            replayed.push((
                envelope.operation.clone(),
                RemoteSyncApplyOutcome::Superseded {
                    reason: SyncConflictReason::ConcurrentFieldEdit,
                },
            ));
            continue;
        }
        transaction
            .execute_batch("SAVEPOINT replay_deferred")
            .map_err(backend)?;
        transaction
            .execute(
                "DELETE FROM sync_received_operations WHERE operation_id = ?1",
                [&operation.operation_id],
            )
            .map_err(backend)?;
        let applied = apply_known_remote(
            transaction,
            operation,
            envelope,
            &operation_json,
            received_at,
            active_device_id,
            gap,
        );
        match applied {
            Ok(outcome) => {
                transaction
                    .execute_batch("RELEASE replay_deferred")
                    .map_err(backend)?;
                if !matches!(outcome, RemoteSyncApplyOutcome::Deferred) {
                    replayed.push((envelope.operation.clone(), outcome));
                }
            }
            Err(error @ StorageError::Busy(_)) => return Err(error),
            Err(error) => {
                transaction
                    .execute_batch("ROLLBACK TO replay_deferred; RELEASE replay_deferred")
                    .map_err(backend)?;
                let raw = serde_json::to_string(&row.raw).map_err(json_backend)?;
                rewrite_received(
                    transaction,
                    &operation.operation_id,
                    "superseded",
                    Some(SyncConflictReason::DomainConflict.code()),
                    &raw,
                )?;
                tracing_detail(transaction, &operation.operation_id, &error)?;
            }
        }
    }
    Ok(replayed)
}

fn tracing_detail(
    transaction: &Transaction<'_>,
    operation_id: &str,
    error: &StorageError,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "UPDATE sync_received_operations SET detail = ?2 WHERE operation_id = ?1",
            params![
                operation_id,
                error.diagnostic(DiagnosticContext::Sync).to_string()
            ],
        )
        .map_err(backend)?;
    Ok(())
}

/// A known operation whose target is missing while an operation this build
/// cannot read is waiting: the target may come out of the replay.
fn defer_behind(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
    operation_json: &str,
    received_at: i64,
) -> Result<(), StorageError> {
    insert_received_operation(
        transaction,
        operation,
        operation_json,
        ReceivedOutcome::Deferred {
            reason: DEFERRED_BEHIND,
        },
        received_at,
    )
}

pub(crate) fn has_deferred_operations(transaction: &Transaction<'_>) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_received_operations WHERE outcome = 'deferred')",
            [],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn record_superseded(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
    operation_json: &str,
    reason: SyncConflictReason,
    source_error: Option<&StorageError>,
    received_at: i64,
) -> Result<(), StorageError> {
    let detail = source_error.map(|error| error.diagnostic(DiagnosticContext::Sync).to_string());
    insert_received_operation(
        transaction,
        operation,
        operation_json,
        ReceivedOutcome::Superseded {
            reason,
            detail: detail.as_deref(),
        },
        received_at,
    )?;
    settle_losing_document(
        transaction,
        &replicated_envelope(operation)?.operation,
        reason,
        operation.server_sequence,
        received_at,
    )
}

/// Keeps a losing body in history and records that its place in the order is
/// taken.
fn settle_losing_document(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    reason: SyncConflictReason,
    server_sequence: u64,
    received_at: i64,
) -> Result<(), StorageError> {
    let Some(note_id) = document_write_target(operation) else {
        return Ok(());
    };
    let exists = current_document_revision(transaction, note_id)?.is_some();
    let note = SupersededNoteState {
        exists,
        sealed: exists && crate::lock::sealed_row(transaction, note_id)?.is_some(),
    };
    let Some(plan) = superseded_document_plan(operation, reason, note) else {
        return Ok(());
    };
    if let Some(markdown) = plan.preserved_markdown {
        preserve_document_version(transaction, plan.note_id, markdown, received_at)?;
    }
    if plan.advances_head {
        advance_document_head_for_note(transaction, plan.note_id, server_sequence)?;
    }
    Ok(())
}

/// Chunked payloads carry their envelope in content storage; the local apply/// Chunked payloads carry their envelope in content storage; the local apply
/// path only accepts operations whose content has already been resolved.
fn replicated_envelope(
    operation: &ReplicatedWorkspaceOperation,
) -> Result<&WorkspaceOperationEnvelope, StorageError> {
    operation.payload.inline_operation().ok_or_else(|| {
        StorageError::InvalidOperation(format!(
            "operation {} references chunked content that must be resolved before it is applied",
            operation.operation_id
        ))
    })
}

/// Attach remote provenance to the tombstones a just-applied delete-family
/// operation created inside this transaction.
fn backfill_tombstone_provenance(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
) -> Result<(), StorageError> {
    let (kind, id, scope) = match &replicated_envelope(operation)?.operation {
        WorkspaceOperation::DeleteTag { id } => ("tag", id.as_str(), ""),
        WorkspaceOperation::DeletePerson { id } => ("person", id.as_str(), ""),
        WorkspaceOperation::PurgeSubtree { root_id, .. } => ("node", root_id.as_str(), ""),
        WorkspaceOperation::RemoveNoteProperty {
            note_id,
            property_id,
            ..
        } => ("note_property", property_id.as_str(), note_id.as_str()),
        WorkspaceOperation::DeleteNotePropertyTemplate { template_id } => {
            ("property_template", template_id.as_str(), "")
        }
        WorkspaceOperation::DeleteTask { id, .. } => ("task", id.as_str(), ""),
        WorkspaceOperation::DeletePrompt { id } => ("prompt", id.as_str(), ""),
        WorkspaceOperation::DeleteAnnotation { id } => ("annotation", id.as_str(), ""),
        WorkspaceOperation::DeleteCalendar(delete) => ("calendar", delete.id.as_str(), ""),
        WorkspaceOperation::DeleteCalendarEvent(delete) => {
            ("calendar_event", delete.id.as_str(), "")
        }
        _ => return Ok(()),
    };
    transaction
        .execute(
            "UPDATE sync_tombstones SET operation_id = ?4, server_sequence = ?5 \
             WHERE entity_kind = ?1 AND (entity_id = ?2 OR root_id = ?2) AND scope_id = ?3 \
             AND operation_id IS NULL",
            params![
                kind,
                id,
                scope,
                operation.operation_id,
                sql_sequence(operation.server_sequence)?
            ],
        )
        .map_err(backend)?;
    Ok(())
}

struct NodeFacts {
    kind: String,
    parent_id: Option<String>,
    title: String,
    deleted_at: Option<i64>,
    available: bool,
}

fn node_facts(transaction: &Transaction<'_>, id: &str) -> Result<Option<NodeFacts>, StorageError> {
    let row = transaction
        .query_row(
            "SELECT kind, parent_id, title, deleted_at \
             FROM workspace_nodes WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                ))
            },
        )
        .optional()
        .map_err(backend)?;
    let Some((kind, parent_id, title, deleted_at)) = row else {
        return Ok(None);
    };
    let available = node_is_available(transaction, id)?;
    Ok(Some(NodeFacts {
        kind,
        parent_id,
        title,
        deleted_at,
        available,
    }))
}

pub(crate) fn tombstoned(
    transaction: &Transaction<'_>,
    entity_kind: &str,
    entity_id: &str,
    scope_id: &str,
) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_tombstones \
             WHERE entity_kind = ?1 AND entity_id = ?2 AND scope_id = ?3)",
            params![entity_kind, entity_id, scope_id],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn placement_tombstoned(
    transaction: &Transaction<'_>,
    placement: &NodePlacement,
) -> Result<bool, StorageError> {
    placement
        .parent_id
        .as_deref()
        .map(|parent_id| tombstoned(transaction, "node", parent_id, ""))
        .transpose()
        .map(Option::unwrap_or_default)
}

fn document_references_tombstoned(
    transaction: &Transaction<'_>,
    document_json: &serde_json::Value,
) -> Result<bool, StorageError> {
    for reference in skriuw_domain::document_references(document_json) {
        let kind = match reference.kind {
            skriuw_domain::ReferenceKind::Tag => "tag",
            skriuw_domain::ReferenceKind::Person => "person",
            skriuw_domain::ReferenceKind::Note => "node",
        };
        if tombstoned(transaction, kind, &reference.target_id, "")? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn person_references_tombstoned(
    transaction: &Transaction<'_>,
    fields: &[&skriuw_domain::NotePropertyField],
) -> Result<bool, StorageError> {
    for field in fields {
        if let skriuw_domain::NotePropertyValue::Person(ids) = &field.value.value {
            for id in ids {
                if tombstoned(transaction, "person", id, "")? {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}

/// The server sequence of the newest document write this device has already
/// incorporated for a note. Zero means the note's body has never arrived
/// through the log, so nothing in the replicated history constrains it.
fn document_head(transaction: &Transaction<'_>, note_id: &str) -> Result<u64, StorageError> {
    transaction
        .query_row(
            "SELECT server_sequence FROM sync_document_heads WHERE note_id = ?1",
            [note_id],
            |row| row_sequence(row, 0),
        )
        .optional()
        .map_err(backend)
        .map(|sequence| sequence.unwrap_or(0))
}

/// Records that a document write is now part of this device's history. Called
/// for applied, echoed, and already-satisfied operations; a superseded write
/// moves the head through `record_superseded` only when it lost on ordering.
fn advance_document_head(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<(), StorageError> {
    let Some(note_id) = written_note(operation) else {
        return Ok(());
    };
    advance_document_head_for_note(transaction, note_id, server_sequence)
}

/// The note whose body an operation writes, directly or next to a task.
fn written_note(operation: &WorkspaceOperation) -> Option<&str> {
    document_write_target(operation)
        .or_else(|| carried_document(operation).map(|document| document.note_id.as_str()))
}

fn advance_document_head_for_note(
    transaction: &Transaction<'_>,
    note_id: &str,
    server_sequence: u64,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO sync_document_heads(note_id, server_sequence) VALUES (?1, ?2) \
             ON CONFLICT(note_id) DO UPDATE SET \
             server_sequence = MAX(server_sequence, excluded.server_sequence)",
            params![note_id, sql_sequence(server_sequence)?],
        )
        .map_err(backend)?;
    Ok(())
}

fn current_document_revision(
    transaction: &Transaction<'_>,
    note_id: &str,
) -> Result<Option<i64>, StorageError> {
    transaction
        .query_row(
            "SELECT revision FROM documents WHERE note_id = ?1",
            [note_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(backend)
}

/// A document write from another device carries the author's own revision
/// counter, which no two devices share. The optimistic guard still runs,
/// anchored to the revision this device holds. A note creation whose identity
/// already exists becomes a write of its body: the node record stays as it is.
fn rebase_remote_document(
    transaction: &Transaction<'_>,
    envelope: &WorkspaceOperationEnvelope,
) -> Result<WorkspaceOperationEnvelope, StorageError> {
    let mut rebased = envelope.clone();
    match &envelope.operation {
        WorkspaceOperation::SaveDocument { note_id, .. }
        | WorkspaceOperation::SaveSealedDocument { note_id, .. } => {
            if let Some(current) = current_document_revision(transaction, note_id)?
                && let WorkspaceOperation::SaveDocument {
                    expected_revision, ..
                }
                | WorkspaceOperation::SaveSealedDocument {
                    expected_revision, ..
                } = &mut rebased.operation
            {
                *expected_revision = current;
            }
        }
        WorkspaceOperation::CreateNote {
            id,
            document_json,
            markdown,
            at,
            ..
        } if node_is_present(transaction, id)? => {
            let current = current_document_revision(transaction, id)?.ok_or_else(|| {
                StorageError::AlreadyExists(format!("node {id} exists without a document"))
            })?;
            rebased.operation = WorkspaceOperation::SaveDocument {
                note_id: id.clone(),
                document_json: document_json.clone(),
                markdown: markdown.clone(),
                word_count: count_words(markdown),
                expected_revision: current,
                at: *at,
            };
        }
        _ => {}
    }
    Ok(rebased)
}

fn node_is_present(transaction: &Transaction<'_>, id: &str) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_nodes WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)
}

/// Apply one reconciliation-approved remote envelope inside its own savepoint
/// so a semantic failure leaves the transaction clean for the next operation.
fn apply_remote_envelope(
    transaction: &Transaction<'_>,
    envelope: &WorkspaceOperationEnvelope,
) -> Result<OperationAck, StorageError> {
    transaction
        .execute_batch("SAVEPOINT remote_operation")
        .map_err(backend)?;
    let result = rebase_remote_document(transaction, envelope).and_then(|applied| {
        apply_operations_in_transaction(
            transaction,
            std::slice::from_ref(&applied),
            HistoryProvenance::Remote,
        )
    });
    match result {
        Ok(acknowledgement) => {
            transaction
                .execute_batch("RELEASE remote_operation")
                .map_err(backend)?;
            Ok(acknowledgement)
        }
        Err(error) => {
            transaction
                .execute_batch("ROLLBACK TO remote_operation; RELEASE remote_operation")
                .map_err(backend)?;
            Err(error)
        }
    }
}

/// An applied operation can reset fields that a later local write of this
/// device owns. Those writes are applied once more on top of it.
pub(crate) fn reapply_outranking_secondary_writes(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    device_id: &str,
    server_sequence: u64,
) -> Result<(), StorageError> {
    for target in sync_write_targets(operation).into_iter().skip(1) {
        if target.entity_kind == "document"
            || !local_write_outranks(transaction, &target, server_sequence)?
        {
            continue;
        }
        for local in outranking_local_operations(transaction, &target, device_id, server_sequence)?
        {
            apply_tolerating_refusal(transaction, local)?;
        }
    }
    Ok(())
}

/// An operation that lost its primary field still resets fields nobody here
/// wrote later. Those land on their own.
fn apply_unopposed_secondary_writes(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<Option<OperationAck>, StorageError> {
    let mut acknowledgement = None;
    for target in sync_write_targets(operation).into_iter().skip(1) {
        if let Some(write) = secondary_write(operation, target.field_group)
            && !local_write_outranks(transaction, &target, server_sequence)?
        {
            acknowledgement = apply_tolerating_refusal(transaction, write)?.or(acknowledgement);
        }
    }
    Ok(acknowledgement)
}

/// What became of the note body a task operation carries.
enum CarriedBody {
    Absent,
    Applied {
        note_id: String,
        acknowledgement: OperationAck,
    },
    Present,
    Lost,
}

impl CarriedBody {
    const fn landed(&self) -> bool {
        matches!(self, Self::Applied { .. } | Self::Present)
    }

    fn acknowledgement(self) -> Option<OperationAck> {
        match self {
            Self::Applied {
                acknowledgement, ..
            } => Some(acknowledgement),
            Self::Absent | Self::Present | Self::Lost => None,
        }
    }
}

/// Decides the body of a task operation by the document rules, whatever was
/// decided about the task itself.
fn apply_carried_document(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
    received_at: i64,
) -> Result<CarriedBody, StorageError> {
    let Some(document) = carried_document(operation) else {
        return Ok(CarriedBody::Absent);
    };
    let at = match operation {
        WorkspaceOperation::UpdateTask { task, .. }
        | WorkspaceOperation::PromoteChecklistTask { task, .. } => task.updated_at,
        WorkspaceOperation::DeleteTask { at, .. } | WorkspaceOperation::DetachTask { at, .. } => {
            *at
        }
        _ => received_at,
    };
    let save = WorkspaceOperationEnvelope::v1(WorkspaceOperation::SaveDocument {
        note_id: document.note_id.clone(),
        document_json: document.document_json.clone(),
        markdown: document.markdown.clone(),
        word_count: document.word_count,
        expected_revision: document.expected_revision,
        at,
    });
    let state = remote_target_state(transaction, &save.operation, server_sequence)?;
    let reason = match reconcile_remote_operation(&save.operation, &state) {
        RemoteOperationDecision::Apply => match apply_remote_envelope(transaction, &save) {
            Ok(acknowledgement) => {
                advance_document_head(transaction, &save.operation, server_sequence)?;
                return Ok(CarriedBody::Applied {
                    note_id: document.note_id.clone(),
                    acknowledgement,
                });
            }
            Err(error) => {
                match remote_apply_failure(&save.operation, remote_apply_error_kind(&error)) {
                    RemoteApplyFailure::Supersede(reason) => reason,
                    RemoteApplyFailure::Abort => return Err(error),
                }
            }
        },
        RemoteOperationDecision::AlreadyApplied => {
            advance_document_head(transaction, &save.operation, server_sequence)?;
            return Ok(CarriedBody::Present);
        }
        RemoteOperationDecision::Superseded { reason } => reason,
        RemoteOperationDecision::ProtocolInvalid { operation_type } => {
            return Err(StorageError::InvalidOperation(format!(
                "operation {operation_type} cannot appear in the replicated sync log"
            )));
        }
    };
    settle_losing_document(
        transaction,
        &save.operation,
        reason,
        server_sequence,
        received_at,
    )?;
    Ok(CarriedBody::Lost)
}

/// A body and the tasks linked from it write each other's title, status and
/// due date. Whichever of the two this device wrote later is applied once
/// more on top of the remote one.
fn reapply_outranking_task_fields(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    device_id: &str,
    server_sequence: u64,
) -> Result<(), StorageError> {
    if let WorkspaceOperation::UpdateTask { task, .. } = operation {
        let source = transaction
            .query_row(
                "SELECT source_note_id FROM workspace_tasks WHERE id = ?1",
                [&task.id],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()
            .map_err(backend)?
            .flatten();
        let Some(note_id) = source else {
            return Ok(());
        };
        if !local_document_write_pending(transaction, &note_id)?
            && document_head(transaction, &note_id)? <= server_sequence
        {
            return Ok(());
        }
        if crate::lock::sealed_row(transaction, &note_id)?.is_some() {
            return Ok(());
        }
        let document = transaction
            .query_row(
                "SELECT document_json FROM documents WHERE note_id = ?1",
                [&note_id],
                |row| row.get::<_, String>(0),
            )
            .map_err(backend)?;
        let document = serde_json::from_str(&document).map_err(json_backend)?;
        return reconcile_note_tasks(transaction, &note_id, &document, task.updated_at);
    }
    match document_write_target(operation) {
        Some(note_id) => {
            reapply_outranking_task_records(transaction, note_id, device_id, server_sequence)
        }
        None => Ok(()),
    }
}

fn reapply_outranking_task_records(
    transaction: &Transaction<'_>,
    note_id: &str,
    device_id: &str,
    server_sequence: u64,
) -> Result<(), StorageError> {
    let tasks = {
        let mut statement = transaction
            .prepare("SELECT id FROM workspace_tasks WHERE source_note_id = ?1 ORDER BY id")
            .map_err(backend)?;
        statement
            .query_map([note_id], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    for task_id in tasks {
        let target = SyncWriteTarget {
            entity_kind: "task",
            entity_id: task_id,
            scope_id: String::new(),
            field_group: "record",
        };
        if !local_write_outranks(transaction, &target, server_sequence)? {
            continue;
        }
        for local in outranking_local_operations(transaction, &target, device_id, server_sequence)?
        {
            let record = task_record_half(&local, true).unwrap_or(local);
            apply_tolerating_refusal(transaction, record)?;
        }
    }
    Ok(())
}

fn merge_applied(outcome: &mut RemoteSyncApplyOutcome, acknowledgement: OperationAck) {
    if let RemoteSyncApplyOutcome::Applied(applied) = outcome {
        applied.revisions.extend(acknowledgement.revisions);
        applied.rank_changes.extend(acknowledgement.rank_changes);
    } else {
        *outcome = RemoteSyncApplyOutcome::Applied(acknowledgement);
    }
}

pub(crate) fn apply_tolerating_refusal(
    transaction: &Transaction<'_>,
    operation: WorkspaceOperation,
) -> Result<Option<OperationAck>, StorageError> {
    let envelope = WorkspaceOperationEnvelope::v1(operation);
    match apply_remote_envelope(transaction, &envelope) {
        Ok(acknowledgement) => Ok(Some(acknowledgement)),
        Err(error)
            if matches!(
                remote_apply_failure(&envelope.operation, remote_apply_error_kind(&error)),
                RemoteApplyFailure::Supersede(_)
            ) =>
        {
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

/// Whether this device holds a document write for the note that has not
/// reached the log yet, queued in the outbox or parked as a blocked
/// operation. A remote author cannot have seen it, so a remote write is
/// concurrent with it no matter how recent its causal base is.
fn local_document_write_pending(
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

fn fill_document_ordering(
    transaction: &Transaction<'_>,
    state: &mut RemoteTargetState,
    note_id: &str,
    server_sequence: u64,
) -> Result<(), StorageError> {
    state.local_write_pending = local_document_write_pending(transaction, note_id)?;
    state.incoming_outranks_head = server_sequence > document_head(transaction, note_id)?;
    Ok(())
}

/// Gather the facts the domain reconciliation rules need for one validated
/// replicated operation. Facts only; every policy decision stays in
/// `skriuw_domain::reconcile_remote_operation`.
fn remote_target_state(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<RemoteTargetState, StorageError> {
    let mut state = RemoteTargetState::default();
    match operation {
        WorkspaceOperation::CreateTag { tag } => {
            state.target_tombstoned = tombstoned(transaction, "tag", &tag.id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT name, color FROM workspace_tags WHERE id = ?1",
                    [&tag.id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                )
                .optional()
                .map_err(backend)?;
            if let Some((name, color)) = existing {
                state.target_exists = true;
                state.state_equivalent = name == tag.name && color == tag.color;
            }
        }
        WorkspaceOperation::RenameTag { id, name } => {
            state.target_tombstoned = tombstoned(transaction, "tag", id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT name FROM workspace_tags WHERE id = ?1",
                    [id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(backend)?;
            if let Some(current) = existing {
                state.target_exists = true;
                state.state_equivalent = current == *name;
            }
        }
        WorkspaceOperation::RecolorTag { id, color } => {
            state.target_tombstoned = tombstoned(transaction, "tag", id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT color FROM workspace_tags WHERE id = ?1",
                    [id],
                    |row| row.get::<_, Option<String>>(0),
                )
                .optional()
                .map_err(backend)?;
            if let Some(current) = existing {
                state.target_exists = true;
                state.state_equivalent = current == *color;
            }
        }
        WorkspaceOperation::DeleteTag { id } => {
            state.target_tombstoned = tombstoned(transaction, "tag", id, "")?;
            state.target_exists = entity_exists(transaction, "workspace_tags", id)?;
        }
        WorkspaceOperation::CreatePerson { person } => {
            state.target_tombstoned = tombstoned(transaction, "person", &person.id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT name, initials, color, note FROM workspace_people WHERE id = ?1",
                    [&person.id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, Option<String>>(2)?,
                            row.get::<_, Option<String>>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(backend)?;
            if let Some((name, initials, color, note)) = existing {
                state.target_exists = true;
                state.state_equivalent = name == person.name
                    && initials == person.initials
                    && color == person.color
                    && note == person.note;
            }
        }
        WorkspaceOperation::RenamePerson { id, name } => {
            state.target_tombstoned = tombstoned(transaction, "person", id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT name FROM workspace_people WHERE id = ?1",
                    [id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(backend)?;
            if let Some(current) = existing {
                state.target_exists = true;
                state.state_equivalent = current == *name;
            }
        }
        WorkspaceOperation::RecolorPerson { id, color } => {
            state.target_tombstoned = tombstoned(transaction, "person", id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT color FROM workspace_people WHERE id = ?1",
                    [id],
                    |row| row.get::<_, Option<String>>(0),
                )
                .optional()
                .map_err(backend)?;
            if let Some(current) = existing {
                state.target_exists = true;
                state.state_equivalent = current == *color;
            }
        }
        WorkspaceOperation::DeletePerson { id } => {
            state.target_tombstoned = tombstoned(transaction, "person", id, "")?;
            state.target_exists = entity_exists(transaction, "workspace_people", id)?;
        }
        WorkspaceOperation::CreateFolder {
            id,
            title,
            placement,
            ..
        } => {
            state.target_tombstoned = tombstoned(transaction, "node", id, "")?;
            state.dependency_tombstoned = placement_tombstoned(transaction, placement)?;
            if let Some(node) = node_facts(transaction, id)? {
                state.target_exists = true;
                state.state_equivalent = node.kind == "folder"
                    && node.title == *title
                    && node.parent_id == placement.parent_id;
            }
        }
        WorkspaceOperation::CreateNote {
            id,
            placement,
            document_json,
            markdown,
            ..
        } => {
            state.target_tombstoned = tombstoned(transaction, "node", id, "")?;
            state.dependency_tombstoned = placement_tombstoned(transaction, placement)?
                || document_references_tombstoned(transaction, document_json)?;
            if let Some(node) = node_facts(transaction, id)? {
                state.target_exists = true;
                state.target_trashed = !node.available;
                let document = transaction
                    .query_row(
                        "SELECT document_json, markdown FROM documents WHERE note_id = ?1",
                        [id],
                        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                    )
                    .optional()
                    .map_err(backend)?;
                state.state_equivalent = node.kind == "note"
                    && document.is_some_and(|(stored_json, stored_markdown)| {
                        documents_equivalent(
                            &stored_json,
                            &stored_markdown,
                            document_json,
                            markdown,
                        )
                    });
                fill_document_ordering(transaction, &mut state, id, server_sequence)?;
            }
        }
        WorkspaceOperation::RenameNode { id, title, .. } => {
            fill_node_target(transaction, &mut state, id)?;
            if let Some(node) = node_facts(transaction, id)? {
                state.state_equivalent = node.title == *title;
            }
        }
        WorkspaceOperation::SetNoteCover { note_id, .. }
        | WorkspaceOperation::SetNoteCoverGradient { note_id, .. }
        | WorkspaceOperation::SetNoteCoverFullWidth { note_id, .. }
        | WorkspaceOperation::SetNoteCoverTransform { note_id, .. } => {
            fill_node_target(transaction, &mut state, note_id)?;
        }
        WorkspaceOperation::MoveNode { id, placement, .. } => {
            fill_node_target(transaction, &mut state, id)?;
            state.dependency_tombstoned = placement_tombstoned(transaction, placement)?;
        }
        WorkspaceOperation::SetNodePinned { id, .. }
        | WorkspaceOperation::SetNodeLocked { id, .. } => {
            fill_node_target(transaction, &mut state, id)?;
        }
        WorkspaceOperation::SaveSealedDocument {
            note_id, sealed, ..
        } => {
            fill_node_target(transaction, &mut state, note_id)?;
            if current_document_revision(transaction, note_id)?.is_some() {
                state.state_equivalent = crate::lock::sealed_row(transaction, note_id)?
                    .is_some_and(|row| row.sealed == *sealed);
                fill_document_ordering(transaction, &mut state, note_id, server_sequence)?;
            } else {
                state.target_exists = false;
            }
        }
        WorkspaceOperation::ConfigureNoteLock { lock, .. } => {
            let existing = crate::lock::read_lock(transaction)?;
            state.target_exists = existing.is_some();
            state.state_equivalent = existing.is_some_and(|stored| stored.config == *lock);
        }
        WorkspaceOperation::RemoveNoteLock { .. } => {
            state.target_exists = crate::lock::read_lock(transaction)?.is_some();
        }
        WorkspaceOperation::SaveDocument {
            note_id,
            document_json,
            markdown,
            ..
        } => {
            fill_node_target(transaction, &mut state, note_id)?;
            state.dependency_tombstoned =
                document_references_tombstoned(transaction, document_json)?;
            let document = transaction
                .query_row(
                    "SELECT document_json, markdown FROM documents WHERE note_id = ?1",
                    [note_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .map_err(backend)?;
            if let Some((stored_json, stored_markdown)) = document {
                state.state_equivalent =
                    documents_equivalent(&stored_json, &stored_markdown, document_json, markdown);
                fill_document_ordering(transaction, &mut state, note_id, server_sequence)?;
            } else {
                state.target_exists = false;
            }
        }
        WorkspaceOperation::TrashSubtree { root_id, at } => {
            state.target_tombstoned = tombstoned(transaction, "node", root_id, "")?;
            if let Some(node) = node_facts(transaction, root_id)? {
                state.target_exists = true;
                state.state_equivalent = node.deleted_at == Some(*at);
            }
        }
        WorkspaceOperation::RestoreSubtree {
            root_id, placement, ..
        } => {
            state.target_tombstoned = tombstoned(transaction, "node", root_id, "")?;
            state.dependency_tombstoned = placement_tombstoned(transaction, placement)?;
            state.target_exists = node_facts(transaction, root_id)?.is_some();
        }
        WorkspaceOperation::PurgeSubtree { root_id, .. } => {
            state.target_tombstoned = tombstoned(transaction, "node", root_id, "")?;
            state.target_exists = node_facts(transaction, root_id)?.is_some();
        }
        WorkspaceOperation::SetNoteProperty { property, .. } => {
            fill_node_target(transaction, &mut state, &property.note_id)?;
            state.target_tombstoned = state.target_tombstoned
                || tombstoned(
                    transaction,
                    "note_property",
                    &property.field.id,
                    &property.note_id,
                )?;
            state.dependency_tombstoned =
                person_references_tombstoned(transaction, &[&property.field])?;
        }
        WorkspaceOperation::RemoveNoteProperty {
            note_id,
            property_id,
            ..
        } => {
            state.target_tombstoned =
                tombstoned(transaction, "note_property", property_id, note_id)?;
            state.dependency_tombstoned = tombstoned(transaction, "node", note_id, "")?;
            state.target_exists = transaction
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM note_properties \
                     WHERE note_id = ?1 AND id = ?2)",
                    params![note_id, property_id],
                    |row| row.get(0),
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::ReorderNoteProperties {
            note_id,
            ordered_property_ids,
            ..
        } => {
            fill_node_target(transaction, &mut state, note_id)?;
            let mut statement = transaction
                .prepare("SELECT id FROM note_properties WHERE note_id = ?1 ORDER BY position")
                .map_err(backend)?;
            let current = statement
                .query_map([note_id], |row| row.get::<_, String>(0))
                .map_err(backend)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(backend)?;
            state.state_equivalent = current == *ordered_property_ids;
        }
        WorkspaceOperation::SetNotePropertyTemplate { template } => {
            state.target_tombstoned =
                tombstoned(transaction, "property_template", &template.id, "")?;
            state.dependency_tombstoned = person_references_tombstoned(
                transaction,
                &template.properties.iter().collect::<Vec<_>>(),
            )?;
        }
        WorkspaceOperation::DeleteNotePropertyTemplate { template_id } => {
            state.target_tombstoned =
                tombstoned(transaction, "property_template", template_id, "")?;
            state.target_exists =
                entity_exists(transaction, "note_property_templates", template_id)?;
        }
        WorkspaceOperation::ReorderNotePropertyTemplates {
            ordered_template_ids,
        } => {
            let mut statement = transaction
                .prepare("SELECT id FROM note_property_templates ORDER BY position")
                .map_err(backend)?;
            let current = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(backend)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(backend)?;
            state.state_equivalent = current == *ordered_template_ids;
        }
        WorkspaceOperation::AttachImage { image } => {
            state.dependency_tombstoned = tombstoned(transaction, "node", &image.note_id, "")?;
            let existing = transaction
                .query_row(
                    "SELECT note_id, content_hash, mime_type, byte_size, width, height, created_at \
                     FROM note_images WHERE id = ?1",
                    [&image.id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, i64>(3)?,
                            row.get::<_, Option<i64>>(4)?,
                            row.get::<_, Option<i64>>(5)?,
                            row.get::<_, i64>(6)?,
                        ))
                    },
                )
                .optional()
                .map_err(backend)?;
            if let Some((note_id, content_hash, mime_type, byte_size, width, height, created_at)) =
                existing
            {
                state.target_exists = true;
                state.state_equivalent = note_id == image.note_id
                    && content_hash == image.content_hash
                    && mime_type == image.mime_type
                    && byte_size == image.byte_size
                    && width == image.width
                    && height == image.height
                    && created_at == image.created_at;
            }
        }
        WorkspaceOperation::CreateTask { task }
        | WorkspaceOperation::PromoteChecklistTask { task, .. } => {
            state.target_tombstoned = tombstoned(transaction, "task", &task.id, "")?;
            state.dependency_tombstoned = task
                .source
                .as_ref()
                .map(|source| tombstoned(transaction, "node", &source.note_id, ""))
                .transpose()?
                .unwrap_or(false);
            state.target_exists = task_exists(transaction, &task.id)?;
        }
        WorkspaceOperation::UpdateTask { task, .. } => {
            state.target_tombstoned = tombstoned(transaction, "task", &task.id, "")?;
            state.target_exists = task_exists(transaction, &task.id)?;
        }
        WorkspaceOperation::DeleteTask { id, .. } | WorkspaceOperation::DetachTask { id, .. } => {
            state.target_tombstoned = tombstoned(transaction, "task", id, "")?;
            state.target_exists = task_exists(transaction, id)?;
        }
        WorkspaceOperation::CreateAnnotation { annotation } => {
            state.target_tombstoned = tombstoned(transaction, "annotation", &annotation.id, "")?;
            state.dependency_tombstoned = tombstoned(transaction, "node", &annotation.note_id, "")?;
            state.target_exists = annotation_exists(transaction, &annotation.id)?;
        }
        WorkspaceOperation::AddAnnotationComment { annotation_id, .. }
        | WorkspaceOperation::UpdateAnnotationComment { annotation_id, .. }
        | WorkspaceOperation::DeleteAnnotationComment { annotation_id, .. } => {
            state.target_tombstoned = tombstoned(transaction, "annotation", annotation_id, "")?;
            state.target_exists = annotation_exists(transaction, annotation_id)?;
        }
        WorkspaceOperation::ResolveAnnotation { id, .. }
        | WorkspaceOperation::ReopenAnnotation { id }
        | WorkspaceOperation::DeleteAnnotation { id } => {
            state.target_tombstoned = tombstoned(transaction, "annotation", id, "")?;
            state.target_exists = annotation_exists(transaction, id)?;
        }
        WorkspaceOperation::SetPrompt { prompt } => {
            state.target_tombstoned = tombstoned(transaction, "prompt", &prompt.id, "")?;
            state.target_exists = entity_exists(transaction, "workspace_prompts", &prompt.id)?;
        }
        WorkspaceOperation::DeletePrompt { id } => {
            state.target_tombstoned = tombstoned(transaction, "prompt", id, "")?;
            state.target_exists = entity_exists(transaction, "workspace_prompts", id)?;
        }
        WorkspaceOperation::SetMediaMetadata { metadata } => {
            let existing = transaction
                .query_row(
                    "SELECT name, alt, folder FROM media_metadata WHERE content_hash = ?1",
                    [&metadata.content_hash],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .optional()
                .map_err(backend)?;
            if let Some((name, alt, folder)) = existing {
                state.target_exists = true;
                state.state_equivalent = name == metadata.name.trim()
                    && alt == metadata.alt.trim()
                    && folder == metadata.folder.trim();
            }
        }
        WorkspaceOperation::SetMathMacros { macros } => {
            state.target_exists = true;
            state.state_equivalent = read_settings(transaction)?.extensions.get("mathMacros")
                == Some(&serde_json::to_value(macros).map_err(json_backend)?);
        }
        WorkspaceOperation::SetDatabaseView { folder_id, view } => {
            state.target_exists = true;
            let settings = read_settings(transaction)?;
            state.state_equivalent = stored_database_view(
                settings.extensions.get(DATABASE_VIEWS_EXTENSION),
                folder_id.as_deref(),
            ) == view.as_ref();
        }
        WorkspaceOperation::SetActiveNote { .. }
        | WorkspaceOperation::UpdateSettings { .. }
        | WorkspaceOperation::RecordProviderImport { .. }
        | WorkspaceOperation::ImportCalendarEvents(_) => {}
        WorkspaceOperation::CreateCalendar(create) => {
            let id = &create.calendar.id;
            state.target_tombstoned = tombstoned(transaction, "calendar", id, "")?;
            if let Some(existing) = crate::calendar::read_calendar(transaction, id)? {
                state.target_exists = true;
                state.state_equivalent = existing == create.calendar;
            }
        }
        WorkspaceOperation::UpdateCalendar(update) => {
            state.target_tombstoned = tombstoned(transaction, "calendar", &update.id, "")?;
            if let Some(existing) = crate::calendar::read_calendar(transaction, &update.id)? {
                state.target_exists = true;
                state.state_equivalent = match &update.change {
                    skriuw_domain::CalendarChange::Name { name } => existing.name == *name,
                    skriuw_domain::CalendarChange::Color { color } => existing.color == *color,
                    skriuw_domain::CalendarChange::Defaults { zone, reminders } => {
                        existing.default_zone == *zone && existing.default_reminders == *reminders
                    }
                };
            }
        }
        WorkspaceOperation::DeleteCalendar(delete) => {
            state.target_tombstoned = tombstoned(transaction, "calendar", &delete.id, "")?;
            state.target_exists = crate::calendar::calendar_exists(transaction, &delete.id)?;
        }
        WorkspaceOperation::CreateCalendarEvent(create) => {
            fill_calendar_create(transaction, &mut state, &create.event, true)?;
        }
        WorkspaceOperation::SplitCalendarSeries(split) => {
            fill_calendar_create(transaction, &mut state, &split.tail, false)?;
        }
        WorkspaceOperation::UpdateCalendarEvent(update) => {
            state.target_tombstoned = tombstoned(transaction, "calendar_event", &update.id, "")?;
            if let Some(existing) = crate::calendar::read_event(transaction, &update.id)? {
                state.target_exists = true;
                state.state_equivalent = match update.change.as_ref() {
                    skriuw_domain::CalendarEventChange::Time { time } => existing.time == *time,
                    skriuw_domain::CalendarEventChange::Details { details } => {
                        existing.details == *details
                    }
                    skriuw_domain::CalendarEventChange::Status { status } => {
                        existing.status == *status
                    }
                    skriuw_domain::CalendarEventChange::Link { link } => existing.link == *link,
                    skriuw_domain::CalendarEventChange::Calendar { calendar_id } => {
                        existing.calendar_id == *calendar_id
                    }
                };
            }
        }
        WorkspaceOperation::DeleteCalendarEvent(delete) => {
            state.target_tombstoned = tombstoned(transaction, "calendar_event", &delete.id, "")?;
            state.target_exists = crate::calendar::event_exists(transaction, &delete.id)?;
        }
    }
    if let Some(target) = primary_write_target(operation) {
        let outranks = local_write_outranks(transaction, &target, server_sequence)?;
        if target.field_group == "created" {
            state.local_create_outranks = outranks
                || crate::calendar::held_row(transaction, target.entity_kind, &target.entity_id)?;
        } else {
            state.local_write_outranks = outranks;
        }
    }
    Ok(state)
}

/// The facts of an event create: its own tombstone, those of its calendar and
/// its series, and whether those exist. A split tail ignores its head.
fn fill_calendar_create(
    transaction: &Transaction<'_>,
    state: &mut RemoteTargetState,
    event: &skriuw_domain::CalendarEvent,
    with_series: bool,
) -> Result<(), StorageError> {
    state.target_tombstoned = tombstoned(transaction, "calendar_event", &event.id, "")?;
    let calendar_gone = tombstoned(transaction, "calendar", &event.calendar_id, "")?;
    let series = event.series_id.as_deref().filter(|_| with_series);
    let series_gone = series
        .map(|id| tombstoned(transaction, "calendar_event", id, ""))
        .transpose()?
        .unwrap_or(false);
    state.dependency_tombstoned = calendar_gone || series_gone;
    let calendar_missing =
        !calendar_gone && !crate::calendar::calendar_exists(transaction, &event.calendar_id)?;
    let series_missing = match series {
        Some(id) => !series_gone && !crate::calendar::event_exists(transaction, id)?,
        None => false,
    };
    state.dependency_missing = calendar_missing || series_missing;
    if let Some(existing) = crate::calendar::read_event(transaction, &event.id)? {
        state.target_exists = true;
        state.state_equivalent = existing == *event;
    }
    Ok(())
}

fn annotation_exists(transaction: &Transaction<'_>, id: &str) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM note_annotations WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn task_exists(transaction: &Transaction<'_>, id: &str) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_tasks WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn fill_node_target(
    transaction: &Transaction<'_>,
    state: &mut RemoteTargetState,
    id: &str,
) -> Result<(), StorageError> {
    state.target_tombstoned = tombstoned(transaction, "node", id, "")?;
    if let Some(node) = node_facts(transaction, id)? {
        state.target_exists = true;
        state.target_trashed = !node.available;
    }
    Ok(())
}

fn entity_exists(
    transaction: &Transaction<'_>,
    table: &str,
    id: &str,
) -> Result<bool, StorageError> {
    let query = match table {
        "workspace_tags" => "SELECT EXISTS(SELECT 1 FROM workspace_tags WHERE id = ?1)",
        "workspace_people" => "SELECT EXISTS(SELECT 1 FROM workspace_people WHERE id = ?1)",
        "note_property_templates" => {
            "SELECT EXISTS(SELECT 1 FROM note_property_templates WHERE id = ?1)"
        }
        "workspace_prompts" => "SELECT EXISTS(SELECT 1 FROM workspace_prompts WHERE id = ?1)",
        _ => return Err(StorageError::Backend("unknown existence table".into())),
    };
    transaction
        .query_row(query, [id], |row| row.get(0))
        .map_err(backend)
}

fn sync_validation(error: SyncValidationError) -> StorageError {
    StorageError::InvalidOperation(error.to_string())
}

pub(crate) fn sql_sequence(sequence: u64) -> Result<i64, StorageError> {
    i64::try_from(sequence)
        .map_err(|_| StorageError::InvalidOperation("sync sequence exceeds SQLite range".into()))
}

fn row_sequence(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value = row.get::<_, i64>(index)?;
    u64::try_from(value).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Integer,
            Box::new(error),
        )
    })
}
