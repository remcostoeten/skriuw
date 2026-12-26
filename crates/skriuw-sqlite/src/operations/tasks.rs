//! Tasks and their links to the notes they came from.

use super::documents::save_document;
use super::nodes::insert_terminal_tombstone;
use super::{misrouted, require_changed, require_note_for};
use crate::error::{backend, json_backend};
use crate::queries::{read_task, read_tasks_where};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use skriuw_domain::{EntityRevision, TaskSourceDocument, WorkspaceOperation, WorkspaceTask};
use skriuw_storage::{HistoryProvenance, StorageError};

pub(super) fn apply_task_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    match operation {
        WorkspaceOperation::CreateTask { task } => {
            insert_task(transaction, task, provenance)?;
        }
        WorkspaceOperation::PromoteChecklistTask { task, document } => {
            save_task_document(
                transaction,
                Some(document.as_ref()),
                task.updated_at,
                provenance,
                revisions,
            )?;
            insert_task(transaction, task, provenance)?;
        }
        WorkspaceOperation::UpdateTask { task, document } => {
            let stored = read_task(transaction, &task.id)?
                .ok_or_else(|| StorageError::NotFound(task.id.clone()))?;
            if provenance == HistoryProvenance::Local
                && (stored.source != task.source || stored.detached_at != task.detached_at)
            {
                return Err(StorageError::InvalidOperation(format!(
                    "task {} source link changes only through promotion or detachment",
                    task.id
                )));
            }
            require_task_references(transaction, task)?;
            transaction
                .execute(
                    "UPDATE workspace_tasks SET title = ?2, status = ?3, priority = ?4, \
                     due_date = ?5, description = ?6, tag_ids_json = ?7, assignee_ids_json = ?8, \
                     updated_at = ?9, reminder_time = COALESCE(?10, reminder_time), \
                     reminder_enabled = COALESCE(?11, reminder_enabled) WHERE id = ?1",
                    params![
                        task.id,
                        task.title,
                        task.status.as_str(),
                        task.priority.as_str(),
                        task.due_date,
                        task.description,
                        serde_json::to_string(&task.tag_ids).map_err(json_backend)?,
                        serde_json::to_string(&task.assignee_ids).map_err(json_backend)?,
                        task.updated_at,
                        task.reminder.as_ref().map(|reminder| &reminder.time),
                        task.reminder.as_ref().map(|reminder| reminder.enabled)
                    ],
                )
                .map_err(backend)?;
            save_task_document(
                transaction,
                document.as_deref(),
                task.updated_at,
                provenance,
                revisions,
            )?;
        }
        WorkspaceOperation::DeleteTask { id, document, at } => {
            let changed = transaction
                .execute("DELETE FROM workspace_tasks WHERE id = ?1", [id])
                .map_err(backend)?;
            require_changed(changed, id)?;
            insert_terminal_tombstone(transaction, "task", id, "", None)?;
            save_task_document(transaction, document.as_deref(), *at, provenance, revisions)?;
        }
        WorkspaceOperation::DetachTask { id, document, at } => {
            let stored =
                read_task(transaction, id)?.ok_or_else(|| StorageError::NotFound(id.clone()))?;
            if stored.source.is_none() {
                return Err(StorageError::InvalidOperation(format!(
                    "task {id} is already detached"
                )));
            }
            detach_tasks(transaction, "id = ?1", &[&id], *at)?;
            save_task_document(transaction, document.as_deref(), *at, provenance, revisions)?;
        }
        _ => return Err(misrouted()),
    }
    Ok(())
}

fn insert_task(
    transaction: &Transaction<'_>,
    task: &WorkspaceTask,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    require_task_references(transaction, task)?;
    if let Some(source) = &task.source {
        require_note_for(transaction, &source.note_id, provenance)?;
        require_document_task_link(transaction, task)?;
    }
    transaction
        .execute(
            "INSERT INTO workspace_tasks \
             (id, title, status, priority, due_date, description, tag_ids_json, \
              assignee_ids_json, source_note_id, source_block_id, detached_at, \
              created_at, updated_at, reminder_time, reminder_enabled) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                task.id,
                task.title,
                task.status.as_str(),
                task.priority.as_str(),
                task.due_date,
                task.description,
                serde_json::to_string(&task.tag_ids).map_err(json_backend)?,
                serde_json::to_string(&task.assignee_ids).map_err(json_backend)?,
                task.source.as_ref().map(|source| &source.note_id),
                task.source.as_ref().map(|source| &source.block_id),
                task.detached_at,
                task.created_at,
                task.updated_at,
                task.reminder.as_ref().map(|reminder| &reminder.time),
                task.reminder
                    .as_ref()
                    .is_some_and(|reminder| reminder.enabled)
            ],
        )
        .map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
    Ok(())
}

/// Removes task tags and assignees whose entity no longer exists. A dangling
/// ID fails snapshot validation, which stops the whole workspace from loading.
pub(crate) fn drop_dangling_task_links(connection: &Connection) -> Result<(), StorageError> {
    for (column, entities) in [
        ("tag_ids_json", "workspace_tags"),
        ("assignee_ids_json", "workspace_people"),
    ] {
        connection
            .execute(
                &format!(
                    "UPDATE workspace_tasks SET {column} = (\
                         SELECT json_group_array(link.value) \
                         FROM json_each(workspace_tasks.{column}) link \
                         WHERE link.value IN (SELECT id FROM {entities})) \
                     WHERE EXISTS (\
                         SELECT 1 FROM json_each(workspace_tasks.{column}) link \
                         WHERE link.value NOT IN (SELECT id FROM {entities}))"
                ),
                [],
            )
            .map_err(backend)?;
    }
    Ok(())
}

fn require_task_references(
    transaction: &Transaction<'_>,
    task: &WorkspaceTask,
) -> Result<(), StorageError> {
    for tag_id in &task.tag_ids {
        transaction
            .query_row(
                "SELECT 1 FROM workspace_tags WHERE id = ?1",
                [tag_id],
                |_| Ok(()),
            )
            .optional()
            .map_err(backend)?
            .ok_or_else(|| StorageError::NotFound(tag_id.clone()))?;
    }
    for person_id in &task.assignee_ids {
        transaction
            .query_row(
                "SELECT 1 FROM workspace_people WHERE id = ?1",
                [person_id],
                |_| Ok(()),
            )
            .optional()
            .map_err(backend)?
            .ok_or_else(|| StorageError::NotFound(person_id.clone()))?;
    }
    Ok(())
}

/// A linked task is only durable once the stored document actually carries its
/// link, so a promotion that did not reach the document fails instead of
/// creating a task nothing points at.
fn require_document_task_link(
    transaction: &Transaction<'_>,
    task: &WorkspaceTask,
) -> Result<(), StorageError> {
    let Some(source) = &task.source else {
        return Ok(());
    };
    let stored = transaction
        .query_row(
            "SELECT document_json FROM documents WHERE note_id = ?1",
            [&source.note_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(source.note_id.clone()))?;
    let document = serde_json::from_str::<serde_json::Value>(&stored).map_err(json_backend)?;
    let links = skriuw_domain::document_task_links(&document);
    let link = skriuw_domain::unique_document_task_link(&links, &task.id).ok_or_else(|| {
        StorageError::InvalidOperation(format!(
            "task {} is not linked from note {}",
            task.id, source.note_id
        ))
    })?;
    if link.block_id != source.block_id {
        return Err(StorageError::InvalidOperation(format!(
            "task {} links block {} but the document links block {}",
            task.id, source.block_id, link.block_id
        )));
    }
    Ok(())
}

fn save_task_document(
    transaction: &Transaction<'_>,
    document: Option<&TaskSourceDocument>,
    at: i64,
    provenance: HistoryProvenance,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    let Some(document) = document else {
        return Ok(());
    };
    save_document(
        transaction,
        &document.note_id,
        &document.document_json,
        &document.markdown,
        document.word_count,
        document.expected_revision,
        at,
        provenance,
        None,
        revisions,
    )
}

/// Bring every task linked to this note back in step with the document that
/// just landed. The document owns the checklist item, so its text, checkbox,
/// and due date win, and a link the document no longer carries detaches its task instead of
/// deleting it.
pub(crate) fn reconcile_note_tasks(
    transaction: &Transaction<'_>,
    note_id: &str,
    document_json: &serde_json::Value,
    at: i64,
) -> Result<(), StorageError> {
    let linked = read_tasks_where(transaction, "source_note_id = ?1", &[&note_id])?;
    if linked.is_empty() {
        return Ok(());
    }
    let links = skriuw_domain::document_task_links(document_json);
    for task in linked {
        let Some(link) = skriuw_domain::unique_document_task_link(&links, &task.id) else {
            detach_tasks(transaction, "id = ?1", &[&task.id.as_str()], at)?;
            continue;
        };
        let status = WorkspaceTask::reconciled_status(task.status, link.checked);
        let source_block_id = link.block_id.as_str();
        let stored_block_id = task
            .source
            .as_ref()
            .map(|source| source.block_id.as_str())
            .unwrap_or_default();
        if status == task.status
            && link.title == task.title
            && link.due_date == task.due_date
            && source_block_id == stored_block_id
        {
            continue;
        }
        transaction
            .execute(
                "UPDATE workspace_tasks \
                 SET title = ?2, status = ?3, due_date = ?4, source_block_id = ?5, updated_at = ?6 \
                 WHERE id = ?1",
                params![
                    task.id,
                    link.title,
                    status.as_str(),
                    link.due_date,
                    source_block_id,
                    at
                ],
            )
            .map_err(backend)?;
    }
    Ok(())
}

/// Clears the source link of the matching tasks while keeping the records
/// themselves. A task whose checklist item disappeared stays visible as
/// detached work rather than vanishing with its source.
pub(crate) fn detach_tasks(
    transaction: &Transaction<'_>,
    predicate: &str,
    parameters: &[&dyn rusqlite::ToSql],
    at: i64,
) -> Result<usize, StorageError> {
    let mut bound = parameters.to_vec();
    let at_index = bound.len() + 1;
    bound.push(&at);
    transaction
        .execute(
            &format!(
                "UPDATE workspace_tasks \
                 SET source_note_id = NULL, source_block_id = NULL, \
                     detached_at = ?{at_index}, updated_at = ?{at_index} \
                 WHERE source_note_id IS NOT NULL AND ({predicate})"
            ),
            bound.as_slice(),
        )
        .map_err(backend)
}
