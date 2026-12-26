use crate::calendar::CalendarOrigin;
use crate::error::{backend, validation};
use crate::lock::expand_operation;
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use skriuw_crypto::ContentKey;
use skriuw_domain::{
    EntityRevision, NodeRankChange, OperationAck, WorkspaceOperation, WorkspaceOperationEnvelope,
};
use skriuw_storage::{HistoryProvenance, StorageError};
use std::collections::BTreeMap;

mod annotations;
mod documents;
mod entities;
mod media;
mod nodes;
mod projections;
mod properties;
mod settings;
mod tasks;

pub(crate) use nodes::insert_terminal_tombstone;
pub use projections::HISTORY_COALESCE_WINDOW_MS;
pub(crate) use projections::{
    count_words, delete_fts, enqueue_history, fts_query, insert_fts, preserve_document_version,
    replace_references,
};
pub(crate) use tasks::{drop_dangling_task_links, reconcile_note_tasks};

pub(crate) const NODE_RANK_GAP: i64 = 1024;

pub(crate) fn validate_operations(
    operations: &[WorkspaceOperationEnvelope],
) -> Result<(), StorageError> {
    skriuw_domain::validate_operation_group(operations).map_err(validation)
}

pub(crate) fn apply_operations_in_transaction(
    transaction: &Transaction<'_>,
    operations: &[WorkspaceOperationEnvelope],
    provenance: HistoryProvenance,
) -> Result<OperationAck, StorageError> {
    apply_operations_with_key(transaction, operations, provenance, None)
}

pub(crate) fn apply_operations_with_key(
    transaction: &Transaction<'_>,
    operations: &[WorkspaceOperationEnvelope],
    provenance: HistoryProvenance,
    key: Option<&ContentKey>,
) -> Result<OperationAck, StorageError> {
    let mut revisions = Vec::new();
    let mut rank_changes = BTreeMap::new();
    for envelope in operations {
        apply_operation(
            transaction,
            &envelope.operation,
            provenance,
            key,
            &mut revisions,
            &mut rank_changes,
        )?;
    }
    Ok(OperationAck {
        applied: operations.len(),
        revisions,
        rank_changes: rank_changes.into_values().collect(),
    })
}

/// Applies renderer-submitted operations, expanding each one against the
/// state the previous ones left so locked bodies stay sealed. Returns the
/// acknowledgement and the operations that actually applied, which are what
/// the sync outbox must carry.
pub(crate) fn apply_submitted_operations(
    transaction: &Transaction<'_>,
    operations: &[WorkspaceOperationEnvelope],
    key: Option<&ContentKey>,
) -> Result<(OperationAck, Vec<WorkspaceOperationEnvelope>), StorageError> {
    let mut revisions = Vec::new();
    let mut rank_changes = BTreeMap::new();
    let mut applied = Vec::with_capacity(operations.len());
    let mut count = 0;
    for envelope in operations {
        for expanded in expand_operation(transaction, envelope, key)? {
            let hold = crate::calendar::local_hold(transaction, &expanded.operation)?;
            if hold == Some(false) {
                crate::sync::require_calendar_gate(transaction)?;
            }
            count += 1;
            apply_operation(
                transaction,
                &expanded.operation,
                HistoryProvenance::Local,
                key,
                &mut revisions,
                &mut rank_changes,
            )?;
            if hold != Some(true) {
                applied.push(expanded);
            }
        }
    }
    Ok((
        OperationAck {
            applied: count,
            revisions,
            rank_changes: rank_changes.into_values().collect(),
        },
        applied,
    ))
}

fn apply_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
    key: Option<&ContentKey>,
    revisions: &mut Vec<EntityRevision>,
    rank_changes: &mut BTreeMap<String, NodeRankChange>,
) -> Result<(), StorageError> {
    match operation {
        WorkspaceOperation::CreateTag { .. }
        | WorkspaceOperation::RenameTag { .. }
        | WorkspaceOperation::RecolorTag { .. }
        | WorkspaceOperation::DeleteTag { .. }
        | WorkspaceOperation::CreatePerson { .. }
        | WorkspaceOperation::RenamePerson { .. }
        | WorkspaceOperation::RecolorPerson { .. }
        | WorkspaceOperation::DeletePerson { .. } => {
            entities::apply_entity_operation(transaction, operation)?;
        }
        WorkspaceOperation::CreateFolder { .. }
        | WorkspaceOperation::CreateNote { .. }
        | WorkspaceOperation::RenameNode { .. }
        | WorkspaceOperation::SetNodePinned { .. }
        | WorkspaceOperation::MoveNode { .. }
        | WorkspaceOperation::TrashSubtree { .. }
        | WorkspaceOperation::RestoreSubtree { .. }
        | WorkspaceOperation::PurgeSubtree { .. } => {
            nodes::apply_node_operation(
                transaction,
                operation,
                provenance,
                revisions,
                rank_changes,
            )?;
        }
        WorkspaceOperation::SetNodeLocked { .. }
        | WorkspaceOperation::SaveSealedDocument { .. }
        | WorkspaceOperation::ConfigureNoteLock { .. }
        | WorkspaceOperation::RemoveNoteLock { .. }
        | WorkspaceOperation::SaveDocument { .. } => {
            documents::apply_document_operation(
                transaction,
                operation,
                provenance,
                key,
                revisions,
            )?;
        }
        WorkspaceOperation::SetNoteCover { .. }
        | WorkspaceOperation::SetNoteCoverGradient { .. }
        | WorkspaceOperation::SetNoteCoverFullWidth { .. }
        | WorkspaceOperation::SetNoteCoverTransform { .. }
        | WorkspaceOperation::AttachImage { .. }
        | WorkspaceOperation::SetMediaMetadata { .. } => {
            media::apply_media_operation(transaction, operation, provenance)?;
        }
        WorkspaceOperation::RecordProviderImport { .. }
        | WorkspaceOperation::SetActiveNote { .. }
        | WorkspaceOperation::UpdateSettings { .. }
        | WorkspaceOperation::SetMathMacros { .. }
        | WorkspaceOperation::SetDatabaseView { .. }
        | WorkspaceOperation::SetPrompt { .. }
        | WorkspaceOperation::DeletePrompt { .. } => {
            settings::apply_workspace_operation(transaction, operation)?;
        }
        WorkspaceOperation::SetNoteProperty { .. }
        | WorkspaceOperation::RemoveNoteProperty { .. }
        | WorkspaceOperation::ReorderNoteProperties { .. }
        | WorkspaceOperation::SetNotePropertyTemplate { .. }
        | WorkspaceOperation::DeleteNotePropertyTemplate { .. }
        | WorkspaceOperation::ReorderNotePropertyTemplates { .. } => {
            properties::apply_property_operation(transaction, operation, provenance)?;
        }
        WorkspaceOperation::CreateTask { .. }
        | WorkspaceOperation::PromoteChecklistTask { .. }
        | WorkspaceOperation::UpdateTask { .. }
        | WorkspaceOperation::DeleteTask { .. }
        | WorkspaceOperation::DetachTask { .. } => {
            tasks::apply_task_operation(transaction, operation, provenance, revisions)?;
        }
        WorkspaceOperation::CreateAnnotation { .. }
        | WorkspaceOperation::AddAnnotationComment { .. }
        | WorkspaceOperation::UpdateAnnotationComment { .. }
        | WorkspaceOperation::DeleteAnnotationComment { .. }
        | WorkspaceOperation::ResolveAnnotation { .. }
        | WorkspaceOperation::ReopenAnnotation { .. }
        | WorkspaceOperation::DeleteAnnotation { .. } => {
            annotations::apply_annotation_operation(transaction, operation, provenance)?;
        }
        WorkspaceOperation::CreateCalendar(_)
        | WorkspaceOperation::UpdateCalendar(_)
        | WorkspaceOperation::DeleteCalendar(_)
        | WorkspaceOperation::CreateCalendarEvent(_)
        | WorkspaceOperation::ImportCalendarEvents(_)
        | WorkspaceOperation::UpdateCalendarEvent(_)
        | WorkspaceOperation::DeleteCalendarEvent(_)
        | WorkspaceOperation::SplitCalendarSeries(_) => {
            let origin = match provenance {
                HistoryProvenance::Remote => CalendarOrigin::Remote,
                _ => CalendarOrigin::Local {
                    held: crate::calendar::local_hold(transaction, operation)?.unwrap_or(false),
                },
            };
            crate::calendar::apply_calendar_operation(transaction, operation, origin)?;
        }
    }
    Ok(())
}

fn misrouted() -> StorageError {
    StorageError::InvalidOperation("operation was routed to the wrong handler".into())
}

pub(super) fn touch_note(
    transaction: &Transaction<'_>,
    note_id: &str,
    at: i64,
) -> Result<(), StorageError> {
    require_changed(
        transaction
            .execute(
                "UPDATE workspace_nodes SET updated_at = ?2 WHERE id = ?1",
                params![note_id, at],
            )
            .map_err(backend)?,
        note_id,
    )
}

/// Trash is one field of a node, so a remote write to another field lands in
/// the trash as well. Local commands keep requiring an available node.
pub(super) fn require_node_for(
    transaction: &Transaction<'_>,
    id: &str,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    if provenance == HistoryProvenance::Remote {
        node_kind(transaction, id)?.ok_or_else(|| StorageError::NotFound(id.into()))?;
    } else {
        require_available_node(transaction, id)?;
    }
    Ok(())
}

pub(super) fn require_note_for(
    transaction: &Transaction<'_>,
    id: &str,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    if provenance == HistoryProvenance::Remote {
        require_note_any_availability(transaction, id)
    } else {
        require_note(transaction, id)
    }
}

pub(super) fn require_note(transaction: &Transaction<'_>, id: &str) -> Result<(), StorageError> {
    match require_available_node(transaction, id)?.as_str() {
        "note" => Ok(()),
        _ => Err(StorageError::InvalidOperation(format!(
            "active entity {id} is not a note"
        ))),
    }
}

fn require_note_any_availability(
    transaction: &Transaction<'_>,
    id: &str,
) -> Result<(), StorageError> {
    match node_kind(transaction, id)?
        .ok_or_else(|| StorageError::NotFound(id.into()))?
        .as_str()
    {
        "note" => Ok(()),
        _ => Err(StorageError::InvalidOperation(format!(
            "entity {id} is not a note"
        ))),
    }
}

pub(super) fn require_available_node(
    transaction: &Transaction<'_>,
    id: &str,
) -> Result<String, StorageError> {
    let kind = transaction
        .prepare_cached("SELECT kind FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get::<_, String>(0))
        .optional()
        .map_err(backend)?;
    let kind = kind.ok_or_else(|| StorageError::NotFound(id.into()))?;
    if !node_is_available(transaction, id)? {
        return Err(StorageError::InvalidOperation(format!(
            "node {id} is unavailable"
        )));
    }
    Ok(kind)
}

pub(crate) fn node_is_available(connection: &Connection, id: &str) -> Result<bool, StorageError> {
    connection
        .prepare_cached(
            "WITH RECURSIVE ancestors(id, parent_id, deleted_at) AS (\
                 SELECT id, parent_id, deleted_at FROM workspace_nodes WHERE id = ?1 \
                 UNION ALL \
                 SELECT parent.id, parent.parent_id, parent.deleted_at \
                 FROM workspace_nodes parent \
                 JOIN ancestors ON parent.id = ancestors.parent_id\
             ) \
             SELECT COUNT(*) > 0 AND COALESCE(MAX(deleted_at IS NOT NULL), 0) = 0 \
             FROM ancestors",
        )
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .map_err(backend)
}

pub(crate) fn node_kind(connection: &Connection, id: &str) -> Result<Option<String>, StorageError> {
    connection
        .prepare_cached("SELECT kind FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .optional()
        .map_err(backend)
}

pub(crate) fn require_changed(changed: usize, id: &str) -> Result<(), StorageError> {
    if changed == 0 {
        Err(StorageError::NotFound(id.into()))
    } else {
        Ok(())
    }
}

pub(crate) fn require_worker(worker_id: &str) -> Result<(), StorageError> {
    if worker_id.trim().is_empty() || worker_id.len() > 128 {
        Err(StorageError::InvalidOperation(
            "history worker id must contain 1 to 128 bytes".into(),
        ))
    } else {
        Ok(())
    }
}

pub(super) fn current_revision(
    transaction: &Transaction<'_>,
    id: &str,
) -> Result<i64, StorageError> {
    transaction
        .prepare_cached("SELECT revision FROM documents WHERE note_id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(id.into()))
}

pub(super) fn node_title(transaction: &Transaction<'_>, id: &str) -> Result<String, StorageError> {
    transaction
        .prepare_cached("SELECT title FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(id.into()))
}
