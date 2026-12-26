use crate::error::{backend, json_backend};
use crate::operations::require_worker;
use crate::queries::read_snapshot;
use crate::sync_heads::{advance_entity_heads, prune_entity_heads};
use crate::sync_restore::{finish_restore, park_restored_outbox};
use crate::{SqliteWorkspace, replace_workspace_in_transaction};
use blocked::{requeue_blocked_row, unresolved_blocked_rows};
use capability::{
    has_deferred_operations, read_capability_row, record_archive_version, replay_deferred,
};
use hydration::{
    carry_history_rows, read_history_cache_rows, read_history_rows, require_hydration_precondition,
};
use merge::{
    advance_document_head, advance_document_head_for_note, replicated_envelope, written_note,
};
use outbox::{
    claimed_operation_keys, mark_database_views_replicated, outbox_operation, outbox_row_count,
    read_outbox_rows, resequence_outbox,
};
use received::{
    ReceivedOutcome, apply_known_remote, insert_received_operation,
    operation_id_at_server_sequence, received_operation, require_matching_received,
};
use rusqlite::{OptionalExtension, TransactionBehavior, params};
use skriuw_domain::{
    BlockedSyncReason, ClientSyncOperation, InitialSyncError, ReplicatedWorkspaceOperation,
    SyncCapabilityView, SyncOperationPayload, SyncValidationError, WORKSPACE_SYNC_PROTOCOL_VERSION,
    WorkspaceArchive, WorkspaceOperation, blocking_requires_release, initial_sync_operations,
    validate_sync_identifier, validate_sync_sequence,
};
use skriuw_storage::{
    BlockedSyncOperation, Diagnostic, ImportSummary, NewSyncConnection, PendingSyncBatch,
    RemoteSyncApplyOutcome, StorageError, SyncConnection, SyncTombstone, WorkspaceSeal,
    WorkspaceSyncQueue,
};
use std::collections::BTreeMap;

mod blocked;
mod capability;
mod hydration;
mod merge;
mod outbox;
mod received;
mod targets;
mod tombstones;

pub(crate) use blocked::{insert_blocked_operation, unresolved_blocked_operations};
pub(crate) use capability::{read_sync_capability, require_calendar_gate};
pub(crate) use merge::{apply_tolerating_refusal, reapply_outranking_secondary_writes};
pub(crate) use outbox::{enqueue_sync_operations, replicate_legacy_database_views};
pub(crate) use tombstones::tombstoned;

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

pub(super) fn read_active_connection(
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

pub(super) fn read_connection(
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

pub(super) fn sync_validation(error: SyncValidationError) -> StorageError {
    StorageError::InvalidOperation(error.to_string())
}

pub(crate) fn sql_sequence(sequence: u64) -> Result<i64, StorageError> {
    i64::try_from(sequence)
        .map_err(|_| StorageError::InvalidOperation("sync sequence exceeds SQLite range".into()))
}

pub(super) fn row_sequence(row: &rusqlite::Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value = row.get::<_, i64>(index)?;
    u64::try_from(value).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            index,
            rusqlite::types::Type::Integer,
            Box::new(error),
        )
    })
}
