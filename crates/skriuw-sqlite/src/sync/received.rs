//! Bookkeeping for operations pulled from the server.

use super::capability::defer_behind;
use super::merge::{
    CarriedBody, advance_document_head, apply_carried_document, apply_remote_envelope,
    apply_unopposed_secondary_writes, merge_applied, reapply_outranking_secondary_writes,
    reapply_outranking_task_fields, reapply_outranking_task_records, record_superseded,
    replicated_envelope,
};
use super::targets::remote_target_state;
use super::tombstones::backfill_tombstone_provenance;
use super::{row_sequence, sql_sequence};
use crate::error::backend;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    RemoteApplyErrorKind, RemoteApplyFailure, RemoteOperationDecision,
    ReplicatedWorkspaceOperation, SyncConflictReason, WorkspaceOperation,
    WorkspaceOperationEnvelope, reconcile_remote_operation, remote_apply_failure, task_record_half,
};
use skriuw_storage::{RemoteSyncApplyOutcome, StorageError};

pub(super) struct ReceivedOperationRow {
    pub(super) device_id: String,
    pub(super) client_sequence: u64,
    pub(super) base_server_sequence: u64,
    pub(super) server_sequence: u64,
    pub(super) operation_json: String,
    pub(super) outcome: String,
}

pub(super) fn received_operation(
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

pub(super) fn operation_id_at_server_sequence(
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

pub(super) fn require_matching_received(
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
pub(super) enum ReceivedOutcome<'a> {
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

pub(super) fn insert_received_operation(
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

pub(super) fn remote_apply_error_kind(error: &StorageError) -> RemoteApplyErrorKind {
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
pub(super) fn apply_known_remote(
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
