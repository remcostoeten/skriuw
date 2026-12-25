//! Applying a remote operation on top of local writes that may outrank it.

use super::outbox::local_document_write_pending;
use super::received::{ReceivedOutcome, insert_received_operation, remote_apply_error_kind};
use super::targets::remote_target_state;
use super::{row_sequence, sql_sequence};
use crate::error::{backend, json_backend};
use crate::operations::{
    apply_operations_in_transaction, count_words, preserve_document_version, reconcile_note_tasks,
};
use crate::sync_heads::{local_write_outranks, outranking_local_operations};
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    OperationAck, RemoteApplyFailure, RemoteOperationDecision, ReplicatedWorkspaceOperation,
    SupersededNoteState, SyncConflictReason, SyncWriteTarget, WorkspaceOperation,
    WorkspaceOperationEnvelope, carried_document, document_write_target,
    reconcile_remote_operation, remote_apply_failure, secondary_write, superseded_document_plan,
    sync_write_targets, task_record_half,
};
use skriuw_storage::{DiagnosticContext, HistoryProvenance, RemoteSyncApplyOutcome, StorageError};

pub(super) fn record_superseded(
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
pub(super) fn replicated_envelope(
    operation: &ReplicatedWorkspaceOperation,
) -> Result<&WorkspaceOperationEnvelope, StorageError> {
    operation.payload.inline_operation().ok_or_else(|| {
        StorageError::InvalidOperation(format!(
            "operation {} references chunked content that must be resolved before it is applied",
            operation.operation_id
        ))
    })
}

/// The server sequence of the newest document write this device has already
/// incorporated for a note. Zero means the note's body has never arrived
/// through the log, so nothing in the replicated history constrains it.
pub(super) fn document_head(
    transaction: &Transaction<'_>,
    note_id: &str,
) -> Result<u64, StorageError> {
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
pub(super) fn advance_document_head(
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
pub(super) fn written_note(operation: &WorkspaceOperation) -> Option<&str> {
    document_write_target(operation)
        .or_else(|| carried_document(operation).map(|document| document.note_id.as_str()))
}

pub(super) fn advance_document_head_for_note(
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

pub(super) fn current_document_revision(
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
pub(super) fn apply_remote_envelope(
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
pub(super) fn apply_unopposed_secondary_writes(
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
pub(super) enum CarriedBody {
    Absent,
    Applied {
        note_id: String,
        acknowledgement: OperationAck,
    },
    Present,
    Lost,
}

impl CarriedBody {
    pub(super) const fn landed(&self) -> bool {
        matches!(self, Self::Applied { .. } | Self::Present)
    }

    pub(super) fn acknowledgement(self) -> Option<OperationAck> {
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
pub(super) fn apply_carried_document(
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
pub(super) fn reapply_outranking_task_fields(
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

pub(super) fn reapply_outranking_task_records(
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

pub(super) fn merge_applied(outcome: &mut RemoteSyncApplyOutcome, acknowledgement: OperationAck) {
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
