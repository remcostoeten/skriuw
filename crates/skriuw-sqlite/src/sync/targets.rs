//! Whether what a remote operation points at exists, is missing or was deleted.

use super::merge::{current_document_revision, document_head};
use super::outbox::local_document_write_pending;
use super::tombstones::{
    document_references_tombstoned, node_facts, person_references_tombstoned, placement_tombstoned,
    tombstoned,
};
use crate::error::{backend, json_backend};
use crate::queries::read_settings;
use crate::sync_heads::local_write_outranks;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    DATABASE_VIEWS_EXTENSION, RemoteTargetState, WorkspaceOperation, documents_equivalent,
    primary_write_target, stored_database_view,
};
use skriuw_storage::StorageError;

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
pub(super) fn remote_target_state(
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
