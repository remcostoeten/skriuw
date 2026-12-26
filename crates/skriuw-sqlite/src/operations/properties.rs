//! Note properties and property templates.

use super::nodes::insert_terminal_tombstone;
use super::{misrouted, require_note, require_note_for, touch_note};
use crate::error::{backend, json_backend};
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{NotePropertyField, NotePropertyValue, WorkspaceOperation};
use skriuw_storage::{HistoryProvenance, StorageError};

pub(super) fn apply_property_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    match operation {
        WorkspaceOperation::SetNoteProperty { property, at } => {
            require_note_for(transaction, &property.note_id, provenance)?;
            require_property_people(transaction, &property.field)?;
            let existing_position = transaction
                .query_row(
                    "SELECT position FROM note_properties WHERE note_id = ?1 AND id = ?2",
                    params![property.note_id, property.field.id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(backend)?;
            let count = transaction
                .query_row(
                    "SELECT COUNT(*) FROM note_properties WHERE note_id = ?1",
                    [&property.note_id],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(backend)?;
            let expected_position = existing_position.unwrap_or(count);
            if property.field.position != expected_position {
                return Err(StorageError::InvalidOperation(format!(
                    "property {} requires position {expected_position}",
                    property.field.id
                )));
            }
            transaction
                .execute(
                    "INSERT INTO note_properties \
                     (note_id, id, name, value_json, options_json, position) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6) \
                     ON CONFLICT(note_id, id) DO UPDATE SET \
                     name = excluded.name, value_json = excluded.value_json, \
                     options_json = excluded.options_json",
                    params![
                        property.note_id,
                        property.field.id,
                        property.field.name,
                        serde_json::to_string(&property.field.value).map_err(json_backend)?,
                        serde_json::to_string(&property.field.options).map_err(json_backend)?,
                        property.field.position
                    ],
                )
                .map_err(backend)?;
            touch_note(transaction, &property.note_id, *at)?;
        }
        WorkspaceOperation::RemoveNoteProperty {
            note_id,
            property_id,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            let position = transaction
                .query_row(
                    "SELECT position FROM note_properties WHERE note_id = ?1 AND id = ?2",
                    params![note_id, property_id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(backend)?
                .ok_or_else(|| StorageError::NotFound(property_id.clone()))?;
            transaction
                .execute(
                    "DELETE FROM note_properties WHERE note_id = ?1 AND id = ?2",
                    params![note_id, property_id],
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "UPDATE note_properties SET position = position - 1 \
                     WHERE note_id = ?1 AND position > ?2",
                    params![note_id, position],
                )
                .map_err(backend)?;
            insert_terminal_tombstone(transaction, "note_property", property_id, note_id, None)?;
            touch_note(transaction, note_id, *at)?;
        }
        WorkspaceOperation::ReorderNoteProperties {
            note_id,
            ordered_property_ids,
            at,
        } => {
            require_note(transaction, note_id)?;
            require_exact_order(
                transaction,
                "note_properties",
                "note_id",
                Some(note_id),
                ordered_property_ids,
            )?;
            for (position, property_id) in ordered_property_ids.iter().enumerate() {
                transaction
                    .execute(
                        "UPDATE note_properties SET position = ?3 \
                         WHERE note_id = ?1 AND id = ?2",
                        params![note_id, property_id, position as i64],
                    )
                    .map_err(backend)?;
            }
            touch_note(transaction, note_id, *at)?;
        }
        WorkspaceOperation::SetNotePropertyTemplate { template } => {
            for field in &template.properties {
                require_property_people(transaction, field)?;
            }
            let existing_position = transaction
                .query_row(
                    "SELECT position FROM note_property_templates WHERE id = ?1",
                    [&template.id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(backend)?;
            let count = transaction
                .query_row("SELECT COUNT(*) FROM note_property_templates", [], |row| {
                    row.get::<_, i64>(0)
                })
                .map_err(backend)?;
            let expected_position = existing_position.unwrap_or(count);
            if template.position != expected_position {
                return Err(StorageError::InvalidOperation(format!(
                    "property template {} requires position {expected_position}",
                    template.id
                )));
            }
            transaction
                .execute(
                    "INSERT INTO note_property_templates (id, name, position) \
                     VALUES (?1, ?2, ?3) \
                     ON CONFLICT(id) DO UPDATE SET name = excluded.name",
                    params![template.id, template.name, template.position],
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "DELETE FROM note_property_template_fields WHERE template_id = ?1",
                    [&template.id],
                )
                .map_err(backend)?;
            insert_template_fields(transaction, &template.id, &template.properties)?;
        }
        WorkspaceOperation::DeleteNotePropertyTemplate { template_id } => {
            let position = transaction
                .query_row(
                    "SELECT position FROM note_property_templates WHERE id = ?1",
                    [template_id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(backend)?
                .ok_or_else(|| StorageError::NotFound(template_id.clone()))?;
            transaction
                .execute(
                    "DELETE FROM note_property_templates WHERE id = ?1",
                    [template_id],
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "UPDATE note_property_templates SET position = position - 1 \
                     WHERE position > ?1",
                    [position],
                )
                .map_err(backend)?;
            insert_terminal_tombstone(transaction, "property_template", template_id, "", None)?;
        }
        WorkspaceOperation::ReorderNotePropertyTemplates {
            ordered_template_ids,
        } => {
            require_exact_order(
                transaction,
                "note_property_templates",
                "",
                None,
                ordered_template_ids,
            )?;
            for (position, template_id) in ordered_template_ids.iter().enumerate() {
                transaction
                    .execute(
                        "UPDATE note_property_templates SET position = ?2 WHERE id = ?1",
                        params![template_id, position as i64],
                    )
                    .map_err(backend)?;
            }
        }
        _ => return Err(misrouted()),
    }
    Ok(())
}

fn require_property_people(
    transaction: &Transaction<'_>,
    field: &NotePropertyField,
) -> Result<(), StorageError> {
    let NotePropertyValue::Person(ids) = &field.value.value else {
        return Ok(());
    };
    for id in ids {
        let exists = transaction
            .query_row("SELECT 1 FROM workspace_people WHERE id = ?1", [id], |_| {
                Ok(())
            })
            .optional()
            .map_err(backend)?
            .is_some();
        if !exists {
            return Err(StorageError::InvalidOperation(format!(
                "dangling property person {id}"
            )));
        }
    }
    Ok(())
}

fn insert_template_fields(
    transaction: &Transaction<'_>,
    template_id: &str,
    fields: &[NotePropertyField],
) -> Result<(), StorageError> {
    for field in fields {
        transaction
            .execute(
                "INSERT INTO note_property_template_fields \
                 (template_id, id, name, value_json, options_json, position) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    template_id,
                    field.id,
                    field.name,
                    serde_json::to_string(&field.value).map_err(json_backend)?,
                    serde_json::to_string(&field.options).map_err(json_backend)?,
                    field.position
                ],
            )
            .map_err(backend)?;
    }
    Ok(())
}

fn require_exact_order(
    transaction: &Transaction<'_>,
    table: &str,
    owner_column: &str,
    owner_id: Option<&str>,
    ordered_ids: &[String],
) -> Result<(), StorageError> {
    let query = if owner_id.is_some() {
        format!("SELECT id FROM {table} WHERE {owner_column} = ?1 ORDER BY id")
    } else {
        format!("SELECT id FROM {table} ORDER BY id")
    };
    let mut statement = transaction.prepare(&query).map_err(backend)?;
    let stored = if let Some(owner_id) = owner_id {
        statement
            .query_map([owner_id], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    } else {
        statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    let mut expected = ordered_ids.to_vec();
    expected.sort();
    if expected != stored {
        return Err(StorageError::InvalidOperation(
            "reorder must contain every stored id exactly once".into(),
        ));
    }
    Ok(())
}
