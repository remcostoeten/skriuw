use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::value::RawValue;
use skriuw_domain::{
    AnnotationComment, AnnotationStatus, HistoryHeader, MediaMetadata, NodeKind, NoteProperty,
    NotePropertyField, NotePropertyOption, NotePropertyTemplate, NoteReferences, OpenedFileState,
    PromptInputShape, PromptParameters, ProviderImportReceipt, SealedPayload, TaskPriority,
    TaskReminder, TaskSource, TaskStatus, VersionedNotePropertyValue, WORKSPACE_PROTOCOL_VERSION,
    WorkspaceAnnotation, WorkspaceArchive, WorkspaceDocument, WorkspaceImage, WorkspaceNode,
    WorkspacePerson, WorkspacePrompt, WorkspaceSettings, WorkspaceSnapshot, WorkspaceTag,
    WorkspaceTask,
};
use skriuw_storage::StorageError;

use crate::error::{backend, json_backend, validation};
use crate::operations::{node_is_available, node_kind};

pub(crate) fn read_snapshot(connection: &Connection) -> Result<WorkspaceSnapshot, StorageError> {
    let documents = read_documents(connection)?;
    let snapshot = read_snapshot_around(connection, documents)?;
    validate_tasks(
        &snapshot.tasks,
        &snapshot
            .documents
            .iter()
            .map(|document| (document.note_id.as_str(), &document.document_json))
            .collect(),
        &snapshot.tags,
        &snapshot.people,
    )?;
    Ok(snapshot)
}

/// The bootstrap snapshot encoded as `WorkspaceSnapshot` JSON. Stored document
/// bodies are copied into the output as raw JSON text; only the bodies a task
/// links to are parsed, to re-prove those links.
pub(crate) fn read_snapshot_json(connection: &Connection) -> Result<String, StorageError> {
    let documents = read_stored_documents(connection)?;
    let WorkspaceSnapshot {
        protocol_version,
        active_note_id,
        nodes,
        documents: _,
        history_headers,
        settings,
        tags,
        people,
        references,
        images,
        media_metadata,
        properties,
        property_templates,
        tasks,
        prompts,
        annotations,
        import_receipts,
        sync_capability,
        calendars,
        calendar_references,
    } = read_snapshot_around(connection, Vec::new())?;
    let source_note_ids = tasks
        .iter()
        .filter_map(|task| task.source.as_ref())
        .map(|source| source.note_id.as_str())
        .collect::<BTreeSet<_>>();
    let source_documents = documents
        .iter()
        .filter(|document| source_note_ids.contains(document.note_id.as_str()))
        .map(|document| {
            serde_json::from_str::<serde_json::Value>(document.document_json.get())
                .map(|body| (document.note_id.as_str(), body))
                .map_err(json_backend)
        })
        .collect::<Result<Vec<_>, _>>()?;
    validate_tasks(
        &tasks,
        &source_documents
            .iter()
            .map(|(note_id, body)| (*note_id, body))
            .collect(),
        &tags,
        &people,
    )?;
    serde_json::to_string(&SnapshotJson {
        protocol_version,
        active_note_id,
        nodes,
        documents,
        history_headers,
        settings,
        tags,
        people,
        references,
        images,
        media_metadata,
        properties,
        property_templates,
        tasks,
        prompts,
        annotations,
        import_receipts,
        sync_capability,
        calendars,
        calendar_references,
    })
    .map_err(|error| StorageError::Backend(format!("snapshot encoding failed: {error}")))
}

/// Mirrors the serialized shape of `WorkspaceSnapshot`, with each document
/// body held as the raw JSON text SQLite stores. `read_snapshot_json`
/// destructures the snapshot exhaustively, so a new snapshot field fails to
/// compile until it is added here too.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotJson {
    protocol_version: u16,
    active_note_id: Option<String>,
    nodes: Vec<WorkspaceNode>,
    documents: Vec<StoredDocument>,
    history_headers: Vec<HistoryHeader>,
    settings: WorkspaceSettings,
    tags: Vec<WorkspaceTag>,
    people: Vec<WorkspacePerson>,
    references: Vec<NoteReferences>,
    images: Vec<WorkspaceImage>,
    media_metadata: Vec<MediaMetadata>,
    properties: Vec<NoteProperty>,
    property_templates: Vec<NotePropertyTemplate>,
    tasks: Vec<WorkspaceTask>,
    prompts: Vec<WorkspacePrompt>,
    annotations: Vec<WorkspaceAnnotation>,
    import_receipts: Vec<ProviderImportReceipt>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sync_capability: Option<skriuw_domain::SyncCapabilityView>,
    calendars: Vec<skriuw_domain::CalendarRecord>,
    calendar_references: Vec<skriuw_domain::CalendarReference>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredDocument {
    note_id: String,
    document_json: Box<RawValue>,
    markdown: String,
    revision: i64,
    word_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    sealed: Option<SealedPayload>,
}

fn read_snapshot_around(
    connection: &Connection,
    documents: Vec<WorkspaceDocument>,
) -> Result<WorkspaceSnapshot, StorageError> {
    let snapshot = WorkspaceSnapshot {
        protocol_version: WORKSPACE_PROTOCOL_VERSION,
        active_note_id: read_active_note(connection)?,
        nodes: read_nodes(connection)?,
        documents,
        history_headers: read_history_headers(connection)?,
        settings: read_settings(connection)?,
        tags: read_tags(connection)?,
        people: read_people(connection)?,
        references: read_references(connection)?,
        images: read_images(connection)?,
        media_metadata: read_media_metadata(connection)?,
        properties: read_properties(connection)?,
        property_templates: read_property_templates(connection)?,
        tasks: read_tasks(connection)?,
        prompts: read_prompts(connection)?,
        annotations: read_annotations(connection)?,
        import_receipts: read_import_receipts(connection)?,
        sync_capability: Some(crate::sync::read_sync_capability(connection)?),
        calendars: crate::calendar::snapshot_calendars(connection)?,
        calendar_references: crate::calendar::snapshot_references(connection)?,
    };
    skriuw_domain::validate_workspace_properties(
        &snapshot.properties,
        &snapshot.property_templates,
        &snapshot.people,
        &snapshot.nodes,
    )
    .map_err(|error| StorageError::Backend(error.to_string()))?;
    skriuw_domain::validate_workspace_prompts(&snapshot.prompts)
        .map_err(|error| StorageError::Backend(error.to_string()))?;
    Ok(snapshot)
}

pub(crate) fn read_import_receipts(
    connection: &Connection,
) -> Result<Vec<ProviderImportReceipt>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT provider, source_key, source_path, note_id, imported_at, \
             opened_format_id, opened_file_hash, opened_note_hash \
             FROM provider_import_receipts ORDER BY provider, source_key, source_path",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(ProviderImportReceipt {
                provider: row.get(0)?,
                source_key: row.get(1)?,
                source_path: row.get(2)?,
                note_id: row.get(3)?,
                imported_at: row.get(4)?,
                opened_file: match (row.get(5)?, row.get(6)?, row.get(7)?) {
                    (Some(format_id), Some(file_hash), Some(note_hash)) => Some(OpenedFileState {
                        format_id,
                        file_hash,
                        note_hash,
                    }),
                    _ => None,
                },
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

const TASK_COLUMNS: &str = "id, title, status, priority, due_date, description, tag_ids_json, \
     assignee_ids_json, source_note_id, source_block_id, detached_at, created_at, updated_at, \
     reminder_time, reminder_enabled";

fn task_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceTask> {
    let source_note_id = row.get::<_, Option<String>>(8)?;
    let source_block_id = row.get::<_, Option<String>>(9)?;
    Ok(WorkspaceTask {
        id: row.get(0)?,
        title: row.get(1)?,
        status: TaskStatus::parse(&row.get::<_, String>(2)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                2,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        priority: TaskPriority::parse(&row.get::<_, String>(3)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                3,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        due_date: row.get(4)?,
        description: row.get(5)?,
        tag_ids: serde_json::from_str(&row.get::<_, String>(6)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                6,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        assignee_ids: serde_json::from_str(&row.get::<_, String>(7)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                7,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        source: source_note_id
            .zip(source_block_id)
            .map(|(note_id, block_id)| TaskSource { note_id, block_id }),
        detached_at: row.get(10)?,
        reminder: match row.get::<_, Option<String>>(13)? {
            Some(time) => Some(TaskReminder {
                enabled: row.get(14)?,
                time,
            }),
            None => None,
        },
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub(crate) fn read_annotations(
    connection: &Connection,
) -> Result<Vec<WorkspaceAnnotation>, StorageError> {
    let mut comments_by_thread: BTreeMap<String, Vec<AnnotationComment>> = BTreeMap::new();
    let mut comment_statement = connection
        .prepare(
            "SELECT annotation_id, id, body_markdown, author_id, created_at, updated_at \
             FROM note_annotation_comments ORDER BY annotation_id, created_at, id",
        )
        .map_err(backend)?;
    let comment_rows = comment_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                AnnotationComment {
                    id: row.get(1)?,
                    body_markdown: row.get(2)?,
                    author_id: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                },
            ))
        })
        .map_err(backend)?;
    for row in comment_rows {
        let (annotation_id, comment) = row.map_err(backend)?;
        comments_by_thread
            .entry(annotation_id)
            .or_default()
            .push(comment);
    }

    let mut statement = connection
        .prepare(
            "SELECT id, note_id, status, anchor_text, created_at, resolved_at \
             FROM note_annotations ORDER BY created_at, id",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<i64>>(5)?,
            ))
        })
        .map_err(backend)?;
    let mut annotations = Vec::new();
    for row in rows {
        let (id, note_id, status, anchor_text, created_at, resolved_at) = row.map_err(backend)?;
        let comments = comments_by_thread.remove(&id).unwrap_or_default();
        annotations.push(WorkspaceAnnotation {
            comments,
            id,
            note_id,
            status: AnnotationStatus::parse(&status).map_err(validation)?,
            anchor_text,
            created_at,
            resolved_at,
        });
    }
    Ok(annotations)
}

pub(crate) fn read_tasks(connection: &Connection) -> Result<Vec<WorkspaceTask>, StorageError> {
    let mut statement = connection
        .prepare(&format!(
            "SELECT {TASK_COLUMNS} FROM workspace_tasks ORDER BY created_at, id"
        ))
        .map_err(backend)?;
    statement
        .query_map([], task_from_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_tasks_where(
    connection: &Connection,
    predicate: &str,
    parameters: &[&dyn rusqlite::ToSql],
) -> Result<Vec<WorkspaceTask>, StorageError> {
    let mut statement = connection
        .prepare_cached(&format!(
            "SELECT {TASK_COLUMNS} FROM workspace_tasks WHERE {predicate} ORDER BY created_at, id"
        ))
        .map_err(backend)?;
    statement
        .query_map(parameters, task_from_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_task(
    connection: &Connection,
    id: &str,
) -> Result<Option<WorkspaceTask>, StorageError> {
    Ok(read_tasks_where(connection, "id = ?1", &[&id])?.pop())
}

const PROMPT_COLUMNS: &str = "id, name, system_prompt, input_shape, temperature_millis, \
     max_output_bytes, built_in_id, created_at, updated_at";

fn prompt_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspacePrompt> {
    Ok(WorkspacePrompt {
        id: row.get(0)?,
        name: row.get(1)?,
        system_prompt: row.get(2)?,
        input_shape: PromptInputShape::parse(&row.get::<_, String>(3)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                3,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        parameters: PromptParameters {
            temperature_millis: row.get(4)?,
            max_output_bytes: row.get(5)?,
        },
        built_in_id: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub(crate) fn read_prompts(connection: &Connection) -> Result<Vec<WorkspacePrompt>, StorageError> {
    let mut statement = connection
        .prepare(&format!(
            "SELECT {PROMPT_COLUMNS} FROM workspace_prompts ORDER BY created_at, id"
        ))
        .map_err(backend)?;
    statement
        .query_map([], prompt_from_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_properties(connection: &Connection) -> Result<Vec<NoteProperty>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT note_id, id, name, value_json, options_json, position \
             FROM note_properties ORDER BY note_id, position, id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            let value =
                serde_json::from_str::<VersionedNotePropertyValue>(&row.get::<_, String>(3)?)
                    .map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            3,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
            let options =
                serde_json::from_str::<Vec<NotePropertyOption>>(&row.get::<_, String>(4)?)
                    .map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
            Ok(NoteProperty {
                note_id: row.get(0)?,
                field: NotePropertyField {
                    id: row.get(1)?,
                    name: row.get(2)?,
                    value,
                    options,
                    position: row.get(5)?,
                },
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_property_templates(
    connection: &Connection,
) -> Result<Vec<NotePropertyTemplate>, StorageError> {
    let mut templates = {
        let mut statement = connection
            .prepare("SELECT id, name, position FROM note_property_templates ORDER BY position, id")
            .map_err(backend)?;
        statement
            .query_map([], |row| {
                Ok(NotePropertyTemplate {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    position: row.get(2)?,
                    properties: Vec::new(),
                })
            })
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    let indexes = templates
        .iter()
        .enumerate()
        .map(|(index, template)| (template.id.clone(), index))
        .collect::<BTreeMap<_, _>>();
    let mut statement = connection
        .prepare(
            "SELECT template_id, id, name, value_json, options_json, position \
             FROM note_property_template_fields ORDER BY template_id, position, id",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                NotePropertyField {
                    id: row.get(1)?,
                    name: row.get(2)?,
                    value: serde_json::from_str::<VersionedNotePropertyValue>(
                        &row.get::<_, String>(3)?,
                    )
                    .map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            3,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?,
                    options: serde_json::from_str::<Vec<NotePropertyOption>>(
                        &row.get::<_, String>(4)?,
                    )
                    .map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?,
                    position: row.get(5)?,
                },
            ))
        })
        .map_err(backend)?;
    for row in rows {
        let (template_id, field) = row.map_err(backend)?;
        let index = indexes
            .get(&template_id)
            .copied()
            .ok_or_else(|| StorageError::Backend("orphaned property template field".into()))?;
        templates[index].properties.push(field);
    }
    Ok(templates)
}

pub(crate) fn read_images(connection: &Connection) -> Result<Vec<WorkspaceImage>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, note_id, content_hash, mime_type, byte_size, width, height, created_at \
             FROM note_images ORDER BY note_id, created_at, id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(WorkspaceImage {
                id: row.get(0)?,
                note_id: row.get(1)?,
                content_hash: row.get(2)?,
                mime_type: row.get(3)?,
                byte_size: row.get(4)?,
                width: row.get(5)?,
                height: row.get(6)?,
                created_at: row.get(7)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_image_content_hashes(
    connection: &Connection,
) -> Result<BTreeSet<String>, StorageError> {
    let mut statement = connection
        .prepare("SELECT DISTINCT content_hash FROM note_images")
        .map_err(backend)?;
    statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(backend)?
        .collect::<Result<BTreeSet<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_media_metadata(
    connection: &Connection,
) -> Result<Vec<MediaMetadata>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT content_hash, name, alt, folder, updated_at \
             FROM media_metadata ORDER BY content_hash",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(MediaMetadata {
                content_hash: row.get(0)?,
                name: row.get(1)?,
                alt: row.get(2)?,
                folder: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_tags(connection: &Connection) -> Result<Vec<WorkspaceTag>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, color, created_at, updated_at, created_in \
             FROM workspace_tags ORDER BY name, id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(WorkspaceTag {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                created_in: row.get(5)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_people(connection: &Connection) -> Result<Vec<WorkspacePerson>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, initials, color, note, created_at, updated_at, created_in \
             FROM workspace_people ORDER BY name, id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(WorkspacePerson {
                id: row.get(0)?,
                name: row.get(1)?,
                initials: row.get(2)?,
                color: row.get(3)?,
                note: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                created_in: row.get(7)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_references(
    connection: &Connection,
) -> Result<Vec<skriuw_domain::NoteReferences>, StorageError> {
    let mut statement = connection.prepare("SELECT source_note_id, kind, target_id FROM document_references ORDER BY source_note_id, kind, target_id").map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(backend)?;
    let mut grouped = BTreeMap::<String, Vec<skriuw_domain::DocumentReference>>::new();
    for row in rows {
        let (note_id, kind, target_id) = row.map_err(backend)?;
        let kind = match kind.as_str() {
            "tag" => skriuw_domain::ReferenceKind::Tag,
            "person" => skriuw_domain::ReferenceKind::Person,
            "note" => skriuw_domain::ReferenceKind::Note,
            _ => return Err(StorageError::Backend("invalid reference kind".into())),
        };
        grouped
            .entry(note_id)
            .or_default()
            .push(skriuw_domain::DocumentReference { kind, target_id });
    }
    Ok(grouped
        .into_iter()
        .map(|(note_id, targets)| skriuw_domain::NoteReferences { note_id, targets })
        .collect())
}

pub(crate) fn read_sidebar_expansion(
    connection: &Connection,
) -> Result<Option<Vec<String>>, StorageError> {
    let raw = connection
        .query_row(
            "SELECT value_json FROM app_state WHERE key = 'sidebar_expanded_folder_ids'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)?;
    let Some(raw) = raw else {
        return Ok(None);
    };
    let stored = serde_json::from_str::<Vec<String>>(&raw).map_err(json_backend)?;
    let mut retained = BTreeSet::new();
    let mut statement = connection
        .prepare_cached("SELECT kind FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?;
    for id in stored {
        let kind = statement
            .query_row([&id], |row| row.get::<_, String>(0))
            .optional()
            .map_err(backend)?;
        if kind.as_deref() == Some("folder") {
            retained.insert(id);
        }
    }
    Ok(Some(retained.into_iter().collect()))
}

pub(crate) fn write_sidebar_expansion(
    transaction: &Transaction<'_>,
    folder_ids: &[String],
) -> Result<(), StorageError> {
    let mut retained = BTreeSet::new();
    let mut statement = transaction
        .prepare_cached("SELECT kind FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?;
    for id in folder_ids {
        let kind = statement
            .query_row([id], |row| row.get::<_, String>(0))
            .optional()
            .map_err(backend)?;
        if kind.as_deref() == Some("folder") {
            retained.insert(id);
        }
    }
    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) \
             VALUES ('sidebar_expanded_folder_ids', ?1) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            [
                serde_json::to_string(&retained.into_iter().collect::<Vec<_>>())
                    .map_err(json_backend)?,
            ],
        )
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn read_pane_layout(connection: &Connection) -> Result<Option<String>, StorageError> {
    connection
        .query_row(
            "SELECT value_json FROM app_state WHERE key = 'workspace_ui_panes'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)
}

pub(crate) fn write_pane_layout(
    transaction: &Transaction<'_>,
    layout_json: &str,
) -> Result<(), StorageError> {
    serde_json::from_str::<serde_json::Value>(layout_json).map_err(|error| {
        StorageError::InvalidOperation(format!("pane layout is not valid JSON: {error}"))
    })?;
    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) VALUES ('workspace_ui_panes', ?1) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            [layout_json],
        )
        .map_err(backend)?;
    Ok(())
}

const NODE_COLUMNS: &str = "id, kind, parent_id, rank, title, icon, cover_image_id, cover_full_width, \
     cover_position_x, cover_position_y, cover_zoom, created_at, updated_at, deleted_at, \
     pinned_at, cover_gradient, locked_at";

fn read_node_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceNode> {
    let kind = match row.get::<_, String>(1)?.as_str() {
        "note" => NodeKind::Note,
        "folder" => NodeKind::Folder,
        other => {
            return Err(rusqlite::Error::FromSqlConversionFailure(
                1,
                rusqlite::types::Type::Text,
                format!("unknown node kind {other}").into(),
            ));
        }
    };
    Ok(WorkspaceNode {
        id: row.get(0)?,
        kind,
        parent_id: row.get(2)?,
        rank: row.get(3)?,
        title: row.get(4)?,
        icon: row.get(5)?,
        cover_image_id: row.get(6)?,
        cover_gradient: row.get(15)?,
        cover_full_width: row.get(7)?,
        cover_position_x: row.get(8)?,
        cover_position_y: row.get(9)?,
        cover_zoom: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        deleted_at: row.get(13)?,
        pinned_at: row.get(14)?,
        locked_at: row.get(16)?,
    })
}

pub(crate) fn read_nodes(connection: &Connection) -> Result<Vec<WorkspaceNode>, StorageError> {
    let mut statement = connection
        .prepare_cached(&format!(
            "SELECT {NODE_COLUMNS} FROM workspace_nodes ORDER BY parent_id, rank, id"
        ))
        .map_err(backend)?;
    let rows = statement.query_map([], read_node_row).map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

pub(crate) fn read_nodes_by_id(
    connection: &Connection,
    ids: &[String],
) -> Result<Vec<WorkspaceNode>, StorageError> {
    let mut statement = connection
        .prepare_cached(&format!(
            "SELECT {NODE_COLUMNS} FROM workspace_nodes \
             WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY parent_id, rank, id"
        ))
        .map_err(backend)?;
    let rows = statement
        .query_map([id_list(ids)?], read_node_row)
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

const DOCUMENT_COLUMNS: &str = "note_id, document_json, markdown, revision, word_count, \
     sealed_body, sealed_nonce, sealed_key_id";

fn document_body_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(error))
}

fn read_sealed_payload(row: &rusqlite::Row<'_>) -> rusqlite::Result<Option<SealedPayload>> {
    row.get::<_, Option<Vec<u8>>>(5)?
        .map(|ciphertext| {
            Ok(SealedPayload {
                scheme: skriuw_domain::NOTE_LOCK_SCHEME.into(),
                key_id: row.get::<_, Option<String>>(7)?.unwrap_or_default(),
                nonce: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                ciphertext: skriuw_crypto::encode_base64(&ciphertext),
            })
        })
        .transpose()
}

fn read_document_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceDocument> {
    let raw = row.get::<_, String>(1)?;
    let document_json = serde_json::from_str(&raw).map_err(document_body_error)?;
    Ok(WorkspaceDocument {
        note_id: row.get(0)?,
        document_json,
        markdown: row.get(2)?,
        revision: row.get(3)?,
        word_count: row.get(4)?,
        sealed: read_sealed_payload(row)?,
    })
}

fn read_stored_document_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredDocument> {
    let document_json = RawValue::from_string(row.get(1)?).map_err(document_body_error)?;
    Ok(StoredDocument {
        note_id: row.get(0)?,
        document_json,
        markdown: row.get(2)?,
        revision: row.get(3)?,
        word_count: row.get(4)?,
        sealed: read_sealed_payload(row)?,
    })
}

pub(crate) fn read_documents(
    connection: &Connection,
) -> Result<Vec<WorkspaceDocument>, StorageError> {
    let mut statement = connection
        .prepare_cached(&format!(
            "SELECT {DOCUMENT_COLUMNS} FROM documents ORDER BY note_id"
        ))
        .map_err(backend)?;
    let rows = statement
        .query_map([], read_document_row)
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

fn read_stored_documents(connection: &Connection) -> Result<Vec<StoredDocument>, StorageError> {
    let mut statement = connection
        .prepare_cached(&format!(
            "SELECT {DOCUMENT_COLUMNS} FROM documents ORDER BY note_id"
        ))
        .map_err(backend)?;
    let rows = statement
        .query_map([], read_stored_document_row)
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

pub(crate) fn read_documents_by_id(
    connection: &Connection,
    ids: &[String],
) -> Result<Vec<WorkspaceDocument>, StorageError> {
    let mut statement = connection
        .prepare_cached(
            "SELECT note_id, document_json, markdown, revision, word_count, \
                    sealed_body, sealed_nonce, sealed_key_id \
             FROM documents WHERE note_id IN (SELECT value FROM json_each(?1)) \
             ORDER BY note_id",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([id_list(ids)?], read_document_row)
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

fn id_list(ids: &[String]) -> Result<String, StorageError> {
    serde_json::to_string(ids).map_err(json_backend)
}

pub(crate) fn read_history_headers(
    connection: &Connection,
) -> Result<Vec<HistoryHeader>, StorageError> {
    let mut statement = connection
        .prepare_cached(
            "WITH RECURSIVE trashed(id) AS (\
                 SELECT id FROM workspace_nodes WHERE deleted_at IS NOT NULL \
                 UNION \
                 SELECT child.id FROM workspace_nodes child \
                 JOIN trashed ON child.parent_id = trashed.id\
             ) \
             SELECT history_cache.note_id, version_id, created_at, summary, additions, deletions, \
             word_count \
             FROM history_cache \
             WHERE history_cache.note_id NOT IN (SELECT id FROM trashed) \
             ORDER BY history_cache.note_id, created_at DESC",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok(HistoryHeader {
                note_id: row.get(0)?,
                version_id: row.get(1)?,
                created_at: row.get(2)?,
                summary: row.get(3)?,
                additions: row.get(4)?,
                deletions: row.get(5)?,
                word_count: row.get(6)?,
            })
        })
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

pub(crate) fn read_settings(connection: &Connection) -> Result<WorkspaceSettings, StorageError> {
    let raw = connection
        .query_row(
            "SELECT value_json FROM app_state WHERE key = 'settings'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)?;
    let settings = match raw {
        Some(raw) => serde_json::from_str::<WorkspaceSettings>(&raw).map_err(json_backend)?,
        None => WorkspaceSettings::default(),
    };
    settings.validate().map_err(validation)?;
    Ok(settings)
}

pub(crate) fn read_active_note(connection: &Connection) -> Result<Option<String>, StorageError> {
    let active_note_id = read_stored_active_note(connection)?;
    match active_note_id {
        Some(note_id)
            if node_is_available(connection, &note_id)?
                && node_kind(connection, &note_id)?.as_deref() == Some("note") =>
        {
            Ok(Some(note_id))
        }
        _ => Ok(None),
    }
}

pub(crate) fn read_stored_active_note(
    connection: &Connection,
) -> Result<Option<String>, StorageError> {
    connection
        .query_row(
            "SELECT value_json FROM app_state WHERE key = 'active_note_id'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)?
        .map(|raw| serde_json::from_str::<Option<String>>(&raw).map_err(json_backend))
        .transpose()
        .map(Option::flatten)
}

pub(crate) fn read_archive(
    connection: &Connection,
    exported_at: i64,
) -> Result<WorkspaceArchive, StorageError> {
    read_archive_with(connection, exported_at, true)
}

/// The archive a checkpoint publishes: rows held on this device stay out.
pub(crate) fn read_checkpoint_archive(
    connection: &Connection,
    exported_at: i64,
) -> Result<WorkspaceArchive, StorageError> {
    read_archive_with(connection, exported_at, false)
}

fn read_archive_with(
    connection: &Connection,
    exported_at: i64,
    with_held: bool,
) -> Result<WorkspaceArchive, StorageError> {
    let calendar = crate::calendar::export_calendar_archive(connection, with_held)?;
    Ok(WorkspaceArchive {
        archive_version: skriuw_domain::WORKSPACE_ARCHIVE_VERSION,
        protocol_version: WORKSPACE_PROTOCOL_VERSION,
        exported_at,
        active_note_id: read_active_note(connection)?,
        nodes: read_nodes(connection)?,
        documents: read_documents(connection)?,
        settings: read_settings(connection)?,
        tags: read_tags(connection)?,
        people: read_people(connection)?,
        properties: read_properties(connection)?,
        property_templates: read_property_templates(connection)?,
        tasks: read_tasks(connection)?,
        prompts: read_prompts(connection)?,
        annotations: read_annotations(connection)?,
        note_lock: crate::lock::read_lock(connection)?.map(|stored| stored.config),
        calendar: None,
    }
    .with_calendar(calendar))
}

/// The task index carries links the schema cannot express on its own, so every
/// materialization re-proves them against the documents and entities it ships
/// with. A drifted link fails loudly here instead of rendering as a task whose
/// source silently goes nowhere.
pub(crate) fn validate_tasks(
    tasks: &[WorkspaceTask],
    note_documents: &BTreeMap<&str, &serde_json::Value>,
    tags: &[WorkspaceTag],
    people: &[WorkspacePerson],
) -> Result<(), StorageError> {
    skriuw_domain::validate_workspace_tasks(
        tasks,
        note_documents,
        &tags.iter().map(|tag| tag.id.as_str()).collect(),
        &people.iter().map(|person| person.id.as_str()).collect(),
    )
    .map_err(|error| StorageError::Backend(error.to_string()))
}
