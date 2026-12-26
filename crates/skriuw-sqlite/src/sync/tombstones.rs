//! Deleted entities, so a late remote operation cannot bring them back.

use super::merge::replicated_envelope;
use super::sql_sequence;
use crate::error::backend;
use crate::operations::node_is_available;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{NodePlacement, ReplicatedWorkspaceOperation, WorkspaceOperation};
use skriuw_storage::StorageError;

/// Attach remote provenance to the tombstones a just-applied delete-family
/// operation created inside this transaction.
pub(super) fn backfill_tombstone_provenance(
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

pub(super) struct NodeFacts {
    pub(super) kind: String,
    pub(super) parent_id: Option<String>,
    pub(super) title: String,
    pub(super) deleted_at: Option<i64>,
    pub(super) available: bool,
}

pub(super) fn node_facts(
    transaction: &Transaction<'_>,
    id: &str,
) -> Result<Option<NodeFacts>, StorageError> {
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

pub(super) fn placement_tombstoned(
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

pub(super) fn document_references_tombstoned(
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

pub(super) fn person_references_tombstoned(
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
