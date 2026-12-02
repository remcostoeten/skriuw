use crate::{AnnotationComment, NodePlacement, TaskSourceDocument, WorkspaceOperation};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct SyncWriteTarget {
    pub entity_kind: &'static str,
    pub entity_id: String,
    pub scope_id: String,
    pub field_group: &'static str,
}

/// The fields an operation overwrites. The first target decides whether a
/// remote operation applies, the rest are fields it resets along the way.
#[must_use]
pub fn sync_write_targets(operation: &WorkspaceOperation) -> Vec<SyncWriteTarget> {
    let mut targets = match operation {
        WorkspaceOperation::CreateTag { tag } => vec![target("tag", &tag.id, "created")],
        WorkspaceOperation::RenameTag { id, .. } => vec![target("tag", id, "name")],
        WorkspaceOperation::RecolorTag { id, .. } => vec![target("tag", id, "color")],
        WorkspaceOperation::CreatePerson { person } => {
            vec![target("person", &person.id, "created")]
        }
        WorkspaceOperation::RenamePerson { id, .. } => vec![target("person", id, "name")],
        WorkspaceOperation::RecolorPerson { id, .. } => vec![target("person", id, "color")],
        WorkspaceOperation::CreateFolder { id, .. } => vec![target("node", id, "created")],
        WorkspaceOperation::RenameNode { id, .. } => vec![target("node", id, "title")],
        WorkspaceOperation::SetNodePinned { id, .. } => vec![target("node", id, "pinned")],
        WorkspaceOperation::SetNodeLocked { id, .. } => vec![target("node", id, "locked")],
        WorkspaceOperation::SetNoteCover {
            note_id, image_id, ..
        } => cover_targets(note_id, image_id.is_none()),
        WorkspaceOperation::SetNoteCoverGradient {
            note_id, gradient, ..
        } => cover_targets(note_id, gradient.is_none()),
        WorkspaceOperation::SetNoteCoverFullWidth { note_id, .. } => {
            vec![target("node", note_id, "cover_width")]
        }
        WorkspaceOperation::SetNoteCoverTransform { note_id, .. } => {
            vec![target("node", note_id, "cover_transform")]
        }
        WorkspaceOperation::MoveNode { id, .. } => vec![target("node", id, "placement")],
        WorkspaceOperation::TrashSubtree { root_id, .. } => {
            vec![target("node", root_id, "lifecycle")]
        }
        WorkspaceOperation::RestoreSubtree { root_id, .. } => vec![
            target("node", root_id, "lifecycle"),
            target("node", root_id, "placement"),
        ],
        WorkspaceOperation::SetNoteProperty { property, .. } => vec![scoped(
            "note_property",
            &property.field.id,
            &property.note_id,
            "record",
        )],
        WorkspaceOperation::SetNotePropertyTemplate { template } => {
            vec![target("property_template", &template.id, "record")]
        }
        WorkspaceOperation::SetMediaMetadata { metadata } => {
            vec![target("media", &metadata.content_hash, "record")]
        }
        WorkspaceOperation::SetMathMacros { .. } => {
            vec![target("math_macros", "workspace", "record")]
        }
        WorkspaceOperation::SetDatabaseView { folder_id, .. } => vec![target(
            "database_view",
            folder_id.as_deref().unwrap_or("all"),
            "record",
        )],
        WorkspaceOperation::SetPrompt { prompt } => vec![target("prompt", &prompt.id, "record")],
        WorkspaceOperation::CreateTask { task }
        | WorkspaceOperation::PromoteChecklistTask { task, .. } => {
            vec![target("task", &task.id, "created")]
        }
        WorkspaceOperation::UpdateTask { task, .. } => vec![target("task", &task.id, "record")],
        WorkspaceOperation::DetachTask { id, .. } => vec![target("task", id, "source")],
        WorkspaceOperation::CreateAnnotation { annotation } => {
            vec![target("annotation", &annotation.id, "created")]
        }
        WorkspaceOperation::UpdateAnnotationComment {
            annotation_id,
            comment_id,
            ..
        } => vec![scoped(
            "annotation_comment",
            comment_id,
            annotation_id,
            "body",
        )],
        WorkspaceOperation::ResolveAnnotation { id, .. }
        | WorkspaceOperation::ReopenAnnotation { id } => vec![target("annotation", id, "status")],
        WorkspaceOperation::ConfigureNoteLock { .. } => {
            vec![target("note_lock", "workspace", "record")]
        }
        WorkspaceOperation::DeleteTask { .. }
        | WorkspaceOperation::DeleteTag { .. }
        | WorkspaceOperation::DeletePerson { .. }
        | WorkspaceOperation::CreateNote { .. }
        | WorkspaceOperation::SaveDocument { .. }
        | WorkspaceOperation::SaveSealedDocument { .. }
        | WorkspaceOperation::RemoveNoteLock { .. }
        | WorkspaceOperation::PurgeSubtree { .. }
        | WorkspaceOperation::SetActiveNote { .. }
        | WorkspaceOperation::UpdateSettings { .. }
        | WorkspaceOperation::AttachImage { .. }
        | WorkspaceOperation::RemoveNoteProperty { .. }
        | WorkspaceOperation::ReorderNoteProperties { .. }
        | WorkspaceOperation::DeleteNotePropertyTemplate { .. }
        | WorkspaceOperation::ReorderNotePropertyTemplates { .. }
        | WorkspaceOperation::RecordProviderImport { .. }
        | WorkspaceOperation::AddAnnotationComment { .. }
        | WorkspaceOperation::DeleteAnnotationComment { .. }
        | WorkspaceOperation::DeleteAnnotation { .. }
        | WorkspaceOperation::DeletePrompt { .. }
        | WorkspaceOperation::DeleteCalendar(_)
        | WorkspaceOperation::DeleteCalendarEvent(_) => Vec::new(),
        WorkspaceOperation::CreateCalendar(operation) => {
            vec![target("calendar", &operation.calendar.id, "created")]
        }
        WorkspaceOperation::UpdateCalendar(operation) => {
            vec![target("calendar", &operation.id, operation.change.field())]
        }
        WorkspaceOperation::CreateCalendarEvent(operation) => {
            vec![target("calendar_event", &operation.event.id, "created")]
        }
        WorkspaceOperation::ImportCalendarEvents(operation) => operation
            .events
            .iter()
            .map(|event| target("calendar_event", &event.id, "created"))
            .collect(),
        WorkspaceOperation::UpdateCalendarEvent(operation) => {
            vec![target(
                "calendar_event",
                &operation.id,
                operation.change.group(),
            )]
        }
        WorkspaceOperation::SplitCalendarSeries(operation) => vec![
            target("calendar_event", &operation.tail.id, "created"),
            target("calendar_event", &operation.id, "time"),
        ],
    };
    if let Some(document) = carried_document(operation) {
        targets.push(target("document", &document.note_id, "body"));
    }
    targets
}

/// The target whose ordering decides the operation's record. A task delete
/// writes only its carried body, so it has none.
#[must_use]
pub fn primary_write_target(operation: &WorkspaceOperation) -> Option<SyncWriteTarget> {
    if matches!(operation, WorkspaceOperation::ImportCalendarEvents(_)) {
        return None;
    }
    sync_write_targets(operation)
        .into_iter()
        .next()
        .filter(|target| target.entity_kind != "document")
}

/// The note body a task operation carries next to its record.
#[must_use]
pub fn carried_document(operation: &WorkspaceOperation) -> Option<&TaskSourceDocument> {
    match operation {
        WorkspaceOperation::UpdateTask { document, .. }
        | WorkspaceOperation::DeleteTask { document, .. }
        | WorkspaceOperation::DetachTask { document, .. } => document.as_deref(),
        WorkspaceOperation::PromoteChecklistTask { document, .. } => Some(document),
        _ => None,
    }
}

/// The record a task operation writes, without the note body it carries. A
/// promotion whose body did not land becomes a detached task.
#[must_use]
pub fn task_record_half(
    operation: &WorkspaceOperation,
    body_landed: bool,
) -> Option<WorkspaceOperation> {
    carried_document(operation)?;
    let mut record = operation.clone();
    match &mut record {
        WorkspaceOperation::UpdateTask { document, .. }
        | WorkspaceOperation::DeleteTask { document, .. }
        | WorkspaceOperation::DetachTask { document, .. } => *document = None,
        WorkspaceOperation::PromoteChecklistTask { task, .. } => {
            let mut task = task.clone();
            if !body_landed {
                task.source = None;
                task.detached_at = Some(task.updated_at);
            }
            record = WorkspaceOperation::CreateTask { task };
        }
        _ => return None,
    }
    Some(record)
}

/// The part of an operation that resets one of its secondary field groups,
/// as an operation of its own.
#[must_use]
pub fn secondary_write(
    operation: &WorkspaceOperation,
    field_group: &str,
) -> Option<WorkspaceOperation> {
    match (operation, field_group) {
        (
            WorkspaceOperation::RestoreSubtree {
                root_id,
                placement,
                at,
            },
            "placement",
        ) => Some(WorkspaceOperation::MoveNode {
            id: root_id.clone(),
            placement: placement.clone(),
            at: *at,
        }),
        (
            WorkspaceOperation::SetNoteCover { note_id, at, .. }
            | WorkspaceOperation::SetNoteCoverGradient { note_id, at, .. },
            "cover_width",
        ) => Some(WorkspaceOperation::SetNoteCoverFullWidth {
            note_id: note_id.clone(),
            full_width: false,
            at: *at,
        }),
        (
            WorkspaceOperation::SetNoteCover { note_id, at, .. }
            | WorkspaceOperation::SetNoteCoverGradient { note_id, at, .. },
            "cover_transform",
        ) => Some(WorkspaceOperation::SetNoteCoverTransform {
            note_id: note_id.clone(),
            position_x: 50.0,
            position_y: 50.0,
            zoom: 1.0,
            at: *at,
        }),
        _ => None,
    }
}

/// The write that puts one field back to the value its entity was created
/// with.
#[must_use]
pub fn created_field(
    create: &WorkspaceOperation,
    target: &SyncWriteTarget,
) -> Option<WorkspaceOperation> {
    let kind = target.entity_kind;
    let id = target.entity_id.as_str();
    match (create, target.field_group) {
        (WorkspaceOperation::CreateTag { tag }, "name") if kind == "tag" && tag.id == id => {
            Some(WorkspaceOperation::RenameTag {
                id: tag.id.clone(),
                name: tag.name.clone(),
            })
        }
        (WorkspaceOperation::CreateTag { tag }, "color") if kind == "tag" && tag.id == id => {
            Some(WorkspaceOperation::RecolorTag {
                id: tag.id.clone(),
                color: tag.color.clone(),
            })
        }
        (WorkspaceOperation::CreatePerson { person }, "name")
            if kind == "person" && person.id == id =>
        {
            Some(WorkspaceOperation::RenamePerson {
                id: person.id.clone(),
                name: person.name.clone(),
            })
        }
        (WorkspaceOperation::CreatePerson { person }, "color")
            if kind == "person" && person.id == id =>
        {
            Some(WorkspaceOperation::RecolorPerson {
                id: person.id.clone(),
                color: person.color.clone(),
            })
        }
        (
            WorkspaceOperation::CreateTask { task }
            | WorkspaceOperation::PromoteChecklistTask { task, .. },
            "record",
        ) if kind == "task" && task.id == id => Some(WorkspaceOperation::UpdateTask {
            task: task.clone(),
            document: None,
        }),
        (WorkspaceOperation::CreateAnnotation { annotation }, "status")
            if kind == "annotation" && annotation.id == id =>
        {
            Some(WorkspaceOperation::ReopenAnnotation {
                id: annotation.id.clone(),
            })
        }
        (WorkspaceOperation::CreateAnnotation { annotation }, "body")
            if kind == "annotation_comment" && annotation.id == target.scope_id =>
        {
            let comment = annotation
                .comments
                .iter()
                .find(|comment| comment.id == id)?;
            Some(created_comment(&annotation.id, comment))
        }
        (
            WorkspaceOperation::AddAnnotationComment {
                annotation_id,
                comment,
            },
            "body",
        ) if kind == "annotation_comment"
            && *annotation_id == target.scope_id
            && comment.id == id =>
        {
            Some(created_comment(annotation_id, comment))
        }
        (
            WorkspaceOperation::CreateFolder {
                id: created,
                title,
                placement,
                at,
            }
            | WorkspaceOperation::CreateNote {
                id: created,
                title,
                placement,
                at,
                ..
            },
            group,
        ) if kind == "node" && created == id => {
            created_node_field(id, title, placement, *at, group)
        }
        _ => None,
    }
}

fn created_comment(annotation_id: &str, comment: &AnnotationComment) -> WorkspaceOperation {
    WorkspaceOperation::UpdateAnnotationComment {
        annotation_id: annotation_id.to_owned(),
        comment_id: comment.id.clone(),
        body_markdown: comment.body_markdown.clone(),
        updated_at: comment.updated_at,
    }
}

fn created_node_field(
    id: &str,
    title: &str,
    placement: &NodePlacement,
    at: i64,
    field_group: &str,
) -> Option<WorkspaceOperation> {
    match field_group {
        "title" => Some(WorkspaceOperation::RenameNode {
            id: id.to_owned(),
            title: title.to_owned(),
            at,
        }),
        "pinned" => Some(WorkspaceOperation::SetNodePinned {
            id: id.to_owned(),
            pinned: false,
            at,
        }),
        "placement" => Some(WorkspaceOperation::MoveNode {
            id: id.to_owned(),
            placement: placement.clone(),
            at,
        }),
        "lifecycle" => Some(WorkspaceOperation::RestoreSubtree {
            root_id: id.to_owned(),
            placement: placement.clone(),
            at,
        }),
        "cover" => Some(WorkspaceOperation::SetNoteCover {
            note_id: id.to_owned(),
            image_id: None,
            at,
        }),
        _ => None,
    }
}

fn cover_targets(note_id: &str, removes_cover: bool) -> Vec<SyncWriteTarget> {
    let mut targets = vec![target("node", note_id, "cover")];
    if removes_cover {
        targets.push(target("node", note_id, "cover_width"));
    }
    targets.push(target("node", note_id, "cover_transform"));
    targets
}

fn target(
    entity_kind: &'static str,
    entity_id: &str,
    field_group: &'static str,
) -> SyncWriteTarget {
    scoped(entity_kind, entity_id, "", field_group)
}

fn scoped(
    entity_kind: &'static str,
    entity_id: &str,
    scope_id: &str,
    field_group: &'static str,
) -> SyncWriteTarget {
    SyncWriteTarget {
        entity_kind,
        entity_id: entity_id.to_owned(),
        scope_id: scope_id.to_owned(),
        field_group,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::{Value, json};

    use super::{primary_write_target, sync_write_targets};
    use crate::{WORKSPACE_OPERATION_SYNC_POLICY_V1, WorkspaceOperation};

    fn task() -> Value {
        json!({
            "id": "e", "title": "t", "status": "todo", "priority": "medium", "dueDate": null,
            "description": "", "tagIds": [], "assigneeIds": [], "source": null,
            "detachedAt": null, "createdAt": 1, "updatedAt": 1,
        })
    }

    fn body() -> Value {
        json!({
            "noteId": "n", "documentJson": {}, "markdown": "", "wordCount": 0,
            "expectedRevision": 1,
        })
    }

    fn field() -> Value {
        json!({
            "id": "e", "name": "f", "options": [], "position": 0,
            "value": { "valueVersion": 1, "type": "text", "value": "v" },
        })
    }

    fn property() -> Value {
        let mut property = field();
        property["noteId"] = json!("n");
        property
    }

    fn comment() -> Value {
        json!({ "id": "c", "bodyMarkdown": "b", "createdAt": 1, "updatedAt": 1 })
    }

    fn place() -> Value {
        json!({ "parentId": null, "position": { "type": "last" } })
    }

    fn samples() -> Vec<(Value, Vec<&'static str>)> {
        let tag = json!({ "id": "e", "name": "t", "color": null, "createdAt": 1, "updatedAt": 1, "createdIn": null });
        let person = json!({ "id": "e", "name": "t", "initials": null, "color": null, "note": null, "createdAt": 1, "updatedAt": 1, "createdIn": null });
        let sealed =
            json!({ "scheme": "s", "nonce": "bm9uY2U=", "ciphertext": "Y2lwaGVy", "keyId": "k" });
        vec![
            (
                json!({"type": "create_tag", "tag": tag}),
                vec!["tag/e//created"],
            ),
            (
                json!({"type": "rename_tag", "id": "e", "name": "x"}),
                vec!["tag/e//name"],
            ),
            (
                json!({"type": "recolor_tag", "id": "e", "color": null}),
                vec!["tag/e//color"],
            ),
            (json!({"type": "delete_tag", "id": "e"}), vec![]),
            (
                json!({"type": "create_person", "person": person}),
                vec!["person/e//created"],
            ),
            (
                json!({"type": "rename_person", "id": "e", "name": "x"}),
                vec!["person/e//name"],
            ),
            (
                json!({"type": "recolor_person", "id": "e", "color": null}),
                vec!["person/e//color"],
            ),
            (json!({"type": "delete_person", "id": "e"}), vec![]),
            (
                json!({"type": "create_folder", "id": "e", "title": "t", "placement": place(), "at": 1}),
                vec!["node/e//created"],
            ),
            (
                json!({"type": "create_note", "id": "e", "title": "t", "placement": place(), "documentJson": {}, "markdown": "", "at": 1}),
                vec![],
            ),
            (
                json!({"type": "rename_node", "id": "e", "title": "t", "at": 1}),
                vec!["node/e//title"],
            ),
            (
                json!({"type": "set_note_cover", "noteId": "e", "imageId": "i", "at": 1}),
                vec!["node/e//cover", "node/e//cover_transform"],
            ),
            (
                json!({"type": "set_note_cover", "noteId": "e", "imageId": null, "at": 1}),
                vec![
                    "node/e//cover",
                    "node/e//cover_width",
                    "node/e//cover_transform",
                ],
            ),
            (
                json!({"type": "set_note_cover_gradient", "noteId": "e", "gradient": "ocean", "at": 1}),
                vec!["node/e//cover", "node/e//cover_transform"],
            ),
            (
                json!({"type": "set_note_cover_full_width", "noteId": "e", "fullWidth": true, "at": 1}),
                vec!["node/e//cover_width"],
            ),
            (
                json!({"type": "set_note_cover_transform", "noteId": "e", "positionX": 1.0, "positionY": 1.0, "zoom": 1.0, "at": 1}),
                vec!["node/e//cover_transform"],
            ),
            (
                json!({"type": "move_node", "id": "e", "placement": place(), "at": 1}),
                vec!["node/e//placement"],
            ),
            (
                json!({"type": "set_node_pinned", "id": "e", "pinned": true, "at": 1}),
                vec!["node/e//pinned"],
            ),
            (
                json!({"type": "set_node_locked", "id": "e", "locked": true, "at": 1}),
                vec!["node/e//locked"],
            ),
            (
                json!({"type": "save_sealed_document", "noteId": "e", "sealed": sealed, "expectedRevision": 1, "at": 1}),
                vec![],
            ),
            (json!({"type": "remove_note_lock", "at": 1}), vec![]),
            (
                json!({"type": "save_document", "noteId": "e", "documentJson": {}, "markdown": "", "wordCount": 0, "expectedRevision": 1, "at": 1}),
                vec![],
            ),
            (
                json!({"type": "trash_subtree", "rootId": "e", "at": 1}),
                vec!["node/e//lifecycle"],
            ),
            (
                json!({"type": "restore_subtree", "rootId": "e", "placement": place(), "at": 1}),
                vec!["node/e//lifecycle", "node/e//placement"],
            ),
            (
                json!({"type": "purge_subtree", "rootId": "e", "trashedBefore": 1}),
                vec![],
            ),
            (json!({"type": "set_active_note", "noteId": null}), vec![]),
            (
                json!({"type": "set_math_macros", "macros": {}}),
                vec!["math_macros/workspace//record"],
            ),
            (
                json!({"type": "set_database_view", "folderId": null, "view": null}),
                vec!["database_view/all//record"],
            ),
            (
                json!({"type": "attach_image", "image": {"id": "i", "noteId": "n", "contentHash": "h", "mimeType": "image/png", "byteSize": 1, "width": null, "height": null, "createdAt": 1}}),
                vec![],
            ),
            (
                json!({"type": "set_media_metadata", "metadata": {"contentHash": "h", "name": "n", "alt": "a", "updatedAt": 1}}),
                vec!["media/h//record"],
            ),
            (
                json!({"type": "set_note_property", "property": property(), "at": 1}),
                vec!["note_property/e/n/record"],
            ),
            (
                json!({"type": "remove_note_property", "noteId": "n", "propertyId": "e", "at": 1}),
                vec![],
            ),
            (
                json!({"type": "reorder_note_properties", "noteId": "n", "orderedPropertyIds": [], "at": 1}),
                vec![],
            ),
            (
                json!({"type": "set_note_property_template", "template": {"id": "e", "name": "t", "position": 0, "properties": []}}),
                vec!["property_template/e//record"],
            ),
            (
                json!({"type": "delete_note_property_template", "templateId": "e"}),
                vec![],
            ),
            (
                json!({"type": "reorder_note_property_templates", "orderedTemplateIds": []}),
                vec![],
            ),
            (
                json!({"type": "record_provider_import", "receipt": {"provider": "p", "sourceKey": "k", "sourcePath": "s", "noteId": "n", "importedAt": 1}}),
                vec![],
            ),
            (
                json!({"type": "create_annotation", "annotation": {"id": "e", "noteId": "n", "status": "open", "anchorText": "a", "createdAt": 1, "comments": []}}),
                vec!["annotation/e//created"],
            ),
            (
                json!({"type": "add_annotation_comment", "annotationId": "e", "comment": comment()}),
                vec![],
            ),
            (
                json!({"type": "update_annotation_comment", "annotationId": "a", "commentId": "e", "bodyMarkdown": "b", "updatedAt": 1}),
                vec!["annotation_comment/e/a/body"],
            ),
            (
                json!({"type": "delete_annotation_comment", "annotationId": "a", "commentId": "e"}),
                vec![],
            ),
            (
                json!({"type": "resolve_annotation", "id": "e", "at": 1}),
                vec!["annotation/e//status"],
            ),
            (
                json!({"type": "reopen_annotation", "id": "e"}),
                vec!["annotation/e//status"],
            ),
            (json!({"type": "delete_annotation", "id": "e"}), vec![]),
            (
                json!({"type": "create_task", "task": task()}),
                vec!["task/e//created"],
            ),
            (
                json!({"type": "update_task", "task": task(), "document": body()}),
                vec!["task/e//record", "document/n//body"],
            ),
            (
                json!({"type": "update_task", "task": task(), "document": null}),
                vec!["task/e//record"],
            ),
            (
                json!({"type": "delete_task", "id": "e", "document": body(), "at": 1}),
                vec!["document/n//body"],
            ),
            (
                json!({"type": "detach_task", "id": "e", "document": body(), "at": 1}),
                vec!["task/e//source", "document/n//body"],
            ),
            (
                json!({"type": "promote_checklist_task", "task": task(), "document": body()}),
                vec!["task/e//created", "document/n//body"],
            ),
            (
                json!({"type": "set_prompt", "prompt": {"id": "e", "name": "p", "systemPrompt": "s", "inputShape": "selection", "parameters": {"temperatureMillis": null, "maxOutputBytes": 1}, "createdAt": 1, "updatedAt": 1}}),
                vec!["prompt/e//record"],
            ),
            (json!({"type": "delete_prompt", "id": "e"}), vec![]),
            (
                json!({"type": "create_calendar", "calendar": calendar()}),
                vec!["calendar/c//created"],
            ),
            (
                json!({"type": "update_calendar", "id": "c", "change": {"field": "color", "color": "teal"}, "at": 1}),
                vec!["calendar/c//color"],
            ),
            (
                json!({"type": "delete_calendar", "id": "c", "at": 1}),
                vec![],
            ),
            (
                json!({"type": "create_calendar_event", "event": event("e", None)}),
                vec!["calendar_event/e//created"],
            ),
            (
                json!({"type": "import_calendar_events", "calendarId": "c", "events": [event("e", None), event("f", None)]}),
                vec!["calendar_event/e//created", "calendar_event/f//created"],
            ),
            (
                json!({"type": "update_calendar_event", "id": "e", "change": {"group": "status", "status": {"status": "cancelled"}}, "at": 1}),
                vec!["calendar_event/e//status"],
            ),
            (
                json!({"type": "delete_calendar_event", "id": "e", "at": 1}),
                vec![],
            ),
            (
                json!({"type": "split_calendar_series", "id": "e", "head": event("e", None)["time"], "tail": event("t", Some(json!({"seriesId": "e", "at": "2026-12-10"}))), "moved": [], "at": 1}),
                vec!["calendar_event/t//created", "calendar_event/e//time"],
            ),
        ]
    }

    fn calendar() -> Value {
        json!({"id": "c", "name": "Home", "color": "blue", "defaultZone": "UTC", "defaultReminders": [], "createdAt": 1, "updatedAt": 1})
    }

    fn event(id: &str, split_from: Option<Value>) -> Value {
        json!({
            "id": id, "calendarId": "c", "uid": format!("{id}@skriuw.com"), "seriesId": null,
            "originalStart": null, "splitFrom": split_from,
            "time": {"start": {"kind": "date", "date": "2026-12-01"}, "end": {"kind": "date", "date": "2026-12-02"}, "rrule": "FREQ=DAILY", "rdates": [], "exdates": []},
            "details": {"title": "", "location": "", "description": "", "reminders": [], "transparency": "busy"},
            "status": {"status": "confirmed"}, "link": {"noteId": null, "taskId": null},
            "createdAt": 1, "updatedAt": 1
        })
    }

    fn parse(sample: &Value) -> WorkspaceOperation {
        serde_json::from_value(sample.clone())
            .unwrap_or_else(|error| panic!("{}: {error}", sample["type"]))
    }

    #[test]
    fn every_replicated_operation_declares_its_targets() {
        let mut seen = BTreeSet::new();
        for (sample, expected) in samples() {
            let operation = parse(&sample);
            seen.insert(operation.sync_policy().operation_type);
            let targets = sync_write_targets(&operation)
                .into_iter()
                .map(|target| {
                    format!(
                        "{}/{}/{}/{}",
                        target.entity_kind, target.entity_id, target.scope_id, target.field_group
                    )
                })
                .collect::<Vec<_>>();
            assert_eq!(targets, expected, "{}", sample["type"]);
        }
        seen.insert("configure_note_lock");
        seen.insert("update_settings");
        let all = WORKSPACE_OPERATION_SYNC_POLICY_V1
            .iter()
            .map(|policy| policy.operation_type)
            .collect::<BTreeSet<_>>();
        assert_eq!(seen, all);
    }

    #[test]
    fn a_create_writes_only_the_created_group() {
        for (sample, _) in samples() {
            let operation = parse(&sample);
            if operation
                .sync_policy()
                .operation_type
                .starts_with("create_")
            {
                assert!(
                    sync_write_targets(&operation)
                        .iter()
                        .all(|target| target.field_group == "created")
                );
            }
        }
    }

    #[test]
    fn deletes_write_no_field() {
        for (sample, _) in samples() {
            let operation = parse(&sample);
            let name = operation.sync_policy().operation_type;
            if name.starts_with("delete_") || name.starts_with("remove_") {
                assert!(
                    sync_write_targets(&operation)
                        .iter()
                        .all(|target| target.entity_kind == "document"),
                    "{name}"
                );
                assert_eq!(primary_write_target(&operation), None, "{name}");
            }
        }
    }
}
