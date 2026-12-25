//! Tags and people.

use super::nodes::insert_terminal_tombstone;
use super::tasks::drop_dangling_task_links;
use super::{misrouted, require_changed};
use crate::error::backend;
use rusqlite::{Transaction, params};
use skriuw_domain::WorkspaceOperation;
use skriuw_storage::StorageError;

pub(super) fn apply_entity_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
) -> Result<(), StorageError> {
    match operation {
        WorkspaceOperation::CreateTag { tag } => {
            transaction
                .execute(
                    "INSERT INTO workspace_tags (id, name, color, created_at, updated_at, created_in) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        tag.id,
                        tag.name,
                        tag.color,
                        tag.created_at,
                        tag.updated_at,
                        tag.created_in
                    ],
                )
                .map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
        }
        WorkspaceOperation::RenameTag { id, name } => {
            require_changed(
                transaction
                    .execute(
                        "UPDATE workspace_tags \
                         SET name = ?2, updated_at = unixepoch('subsec') * 1000 WHERE id = ?1",
                        params![id, name],
                    )
                    .map_err(backend)?,
                id,
            )?;
        }
        WorkspaceOperation::RecolorTag { id, color } => {
            require_changed(
                transaction
                    .execute(
                        "UPDATE workspace_tags \
                         SET color = ?2, updated_at = unixepoch('subsec') * 1000 WHERE id = ?1",
                        params![id, color],
                    )
                    .map_err(backend)?,
                id,
            )?;
        }
        WorkspaceOperation::DeleteTag { id } => {
            require_changed(
                transaction
                    .execute("DELETE FROM workspace_tags WHERE id = ?1", [id])
                    .map_err(backend)?,
                id,
            )?;
            transaction
                .execute(
                    "DELETE FROM document_references WHERE kind = 'tag' AND target_id = ?1",
                    [id],
                )
                .map_err(backend)?;
            drop_dangling_task_links(transaction)?;
            insert_terminal_tombstone(transaction, "tag", id, "", None)?;
        }
        WorkspaceOperation::CreatePerson { person } => {
            transaction.execute("INSERT INTO workspace_people (id, name, initials, color, note, created_at, updated_at, created_in) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)", params![person.id, person.name, person.initials, person.color, person.note, person.created_at, person.updated_at, person.created_in]).map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
        }
        WorkspaceOperation::RenamePerson { id, name } => {
            require_changed(
                transaction
                    .execute(
                        "UPDATE workspace_people \
                         SET name = ?2, updated_at = unixepoch('subsec') * 1000 WHERE id = ?1",
                        params![id, name],
                    )
                    .map_err(backend)?,
                id,
            )?;
        }
        WorkspaceOperation::RecolorPerson { id, color } => {
            require_changed(
                transaction
                    .execute(
                        "UPDATE workspace_people \
                         SET color = ?2, updated_at = unixepoch('subsec') * 1000 WHERE id = ?1",
                        params![id, color],
                    )
                    .map_err(backend)?,
                id,
            )?;
        }
        WorkspaceOperation::DeletePerson { id } => {
            let referenced = transaction
                .query_row(
                    "SELECT EXISTS(\
                         SELECT 1 FROM note_properties property, \
                         json_each(json_extract(property.value_json, '$.value')) value \
                         WHERE json_extract(property.value_json, '$.type') = 'person' \
                         AND value.value = ?1 \
                         UNION ALL \
                         SELECT 1 FROM note_property_template_fields field, \
                         json_each(json_extract(field.value_json, '$.value')) value \
                         WHERE json_extract(field.value_json, '$.type') = 'person' \
                         AND value.value = ?1\
                     )",
                    [id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(backend)?;
            if referenced {
                return Err(StorageError::InvalidOperation(format!(
                    "person {id} is referenced by a note property or template"
                )));
            }
            require_changed(
                transaction
                    .execute("DELETE FROM workspace_people WHERE id = ?1", [id])
                    .map_err(backend)?,
                id,
            )?;
            transaction
                .execute(
                    "DELETE FROM document_references WHERE kind = 'person' AND target_id = ?1",
                    [id],
                )
                .map_err(backend)?;
            drop_dangling_task_links(transaction)?;
            insert_terminal_tombstone(transaction, "person", id, "", None)?;
        }
        _ => return Err(misrouted()),
    }
    Ok(())
}
