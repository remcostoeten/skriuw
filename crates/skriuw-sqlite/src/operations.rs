use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use skriuw_crypto::ContentKey;
use skriuw_domain::{
    AnnotationComment, DATABASE_VIEWS_EXTENSION, EntityRevision, NodeKind, NodePlacement,
    NodePosition, NodeRankChange, NotePropertyField, NotePropertyValue, OperationAck,
    REPLICATED_SETTING_EXTENSIONS, TaskSourceDocument, WorkspaceOperation,
    WorkspaceOperationEnvelope, WorkspacePrompt, WorkspaceSettings, WorkspaceTask,
    merge_database_view,
};
use skriuw_storage::{HistoryProvenance, StorageError};
use uuid::Uuid;

use crate::calendar::CalendarOrigin;
use crate::error::{backend, json_backend, validation};
use crate::fts_keyed_by_document_rowid;
use crate::lock::{
    self, discard_pending_history, expand_operation, scrub_note_projections, seal_document,
    subtree_nodes, write_sealed_body,
};
use crate::queries::{read_settings, read_stored_active_note, read_task, read_tasks_where};

pub(crate) const NODE_RANK_GAP: i64 = 1024;

pub(crate) fn validate_operations(
    operations: &[WorkspaceOperationEnvelope],
) -> Result<(), StorageError> {
    skriuw_domain::validate_operation_group(operations).map_err(validation)
}

/// Rebuild the outgoing reference rows of one note from its document. A local
/// write fails closed on a dangling reference. The sync apply path tolerates a
/// mention of a note that has not arrived yet: the row is skipped and
/// remembered in `sync_dangling_references`, and `resolve_dangling_references`
/// re-runs this once the mentioned note is created.
pub(crate) fn replace_references(
    transaction: &Transaction<'_>,
    note_id: &str,
    document: &serde_json::Value,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    transaction
        .prepare_cached("DELETE FROM document_references WHERE source_note_id = ?1")
        .map_err(backend)?
        .execute([note_id])
        .map_err(backend)?;
    for reference in skriuw_domain::document_references(document) {
        let exists = match reference.kind {
            skriuw_domain::ReferenceKind::Tag => transaction
                .prepare_cached("SELECT 1 FROM workspace_tags WHERE id = ?1")
                .map_err(backend)?
                .query_row([&reference.target_id], |_| Ok(()))
                .optional()
                .map_err(backend)?
                .is_some(),
            skriuw_domain::ReferenceKind::Person => transaction
                .prepare_cached("SELECT 1 FROM workspace_people WHERE id = ?1")
                .map_err(backend)?
                .query_row([&reference.target_id], |_| Ok(()))
                .optional()
                .map_err(backend)?
                .is_some(),
            skriuw_domain::ReferenceKind::Note => transaction
                .prepare_cached("SELECT 1 FROM workspace_nodes WHERE id = ?1 AND kind = 'note'")
                .map_err(backend)?
                .query_row([&reference.target_id], |_| Ok(()))
                .optional()
                .map_err(backend)?
                .is_some(),
        };
        if !exists {
            if provenance == HistoryProvenance::Remote
                && reference.kind == skriuw_domain::ReferenceKind::Note
            {
                transaction
                    .prepare_cached(
                        "INSERT OR IGNORE INTO sync_dangling_references(note_id, target_id) \
                         VALUES (?1, ?2)",
                    )
                    .map_err(backend)?
                    .execute(params![note_id, reference.target_id])
                    .map_err(backend)?;
                continue;
            }
            return Err(StorageError::InvalidOperation(format!(
                "dangling reference {}",
                reference.target_id
            )));
        }
        let kind = match reference.kind {
            skriuw_domain::ReferenceKind::Tag => "tag",
            skriuw_domain::ReferenceKind::Person => "person",
            skriuw_domain::ReferenceKind::Note => "note",
        };
        transaction.execute("INSERT INTO document_references (source_note_id, kind, target_id) VALUES (?1, ?2, ?3)", params![note_id, kind, reference.target_id]).map_err(backend)?;
    }
    crate::calendar::replace_calendar_references(transaction, note_id, document)
}

/// Re-resolve every note whose mention of `target_id` was parked as dangling,
/// now that the target exists. Sources whose document is gone are forgotten.
pub(crate) fn resolve_dangling_references(
    transaction: &Transaction<'_>,
    target_id: &str,
) -> Result<(), StorageError> {
    let sources = {
        let mut statement = transaction
            .prepare("SELECT note_id FROM sync_dangling_references WHERE target_id = ?1 ORDER BY note_id")
            .map_err(backend)?;
        statement
            .query_map([target_id], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    for source_note_id in sources {
        transaction
            .execute(
                "DELETE FROM sync_dangling_references WHERE note_id = ?1 AND target_id = ?2",
                params![source_note_id, target_id],
            )
            .map_err(backend)?;
        let document = transaction
            .query_row(
                "SELECT document_json FROM documents WHERE note_id = ?1",
                [&source_note_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(backend)?;
        let Some(document) = document else {
            continue;
        };
        let document = serde_json::from_str(&document).map_err(json_backend)?;
        replace_references(
            transaction,
            &source_note_id,
            &document,
            HistoryProvenance::Remote,
        )?;
    }
    Ok(())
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
        WorkspaceOperation::RecordProviderImport { receipt } => {
            transaction
                .execute(
                    "INSERT INTO provider_import_receipts \
                     (provider, source_key, source_path, note_id, imported_at, \
                     opened_format_id, opened_file_hash, opened_note_hash) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
                     ON CONFLICT(provider, source_key, source_path) DO UPDATE SET \
                     note_id = excluded.note_id, imported_at = excluded.imported_at, \
                     opened_format_id = excluded.opened_format_id, \
                     opened_file_hash = excluded.opened_file_hash, \
                     opened_note_hash = excluded.opened_note_hash",
                    params![
                        receipt.provider,
                        receipt.source_key,
                        receipt.source_path,
                        receipt.note_id,
                        receipt.imported_at,
                        receipt.opened_file.as_ref().map(|state| &state.format_id),
                        receipt.opened_file.as_ref().map(|state| &state.file_hash),
                        receipt.opened_file.as_ref().map(|state| &state.note_hash)
                    ],
                )
                .map_err(backend)?;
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
        WorkspaceOperation::CreateFolder {
            id,
            title,
            placement,
            at,
        } => {
            require_parent_folder(transaction, placement.parent_id.as_deref(), provenance)?;
            let placement = &effective_placement(transaction, placement, provenance)?;
            let rank = allocate_rank(transaction, id, placement, rank_changes)?;
            transaction
                .execute(
                    "INSERT INTO workspace_nodes \
                     (id, kind, parent_id, rank, title, created_at, updated_at) \
                     VALUES (?1, 'folder', ?2, ?3, ?4, ?5, ?5)",
                    params![id, placement.parent_id, rank, title, at],
                )
                .map_err(backend)?;
            record_rank_change(rank_changes, id, &placement.parent_id, rank);
        }
        WorkspaceOperation::CreateNote {
            id,
            title,
            placement,
            document_json,
            markdown,
            at,
        } => {
            require_parent_folder(transaction, placement.parent_id.as_deref(), provenance)?;
            let placement = &effective_placement(transaction, placement, provenance)?;
            let rank = allocate_rank(transaction, id, placement, rank_changes)?;
            transaction
                .execute(
                    "INSERT INTO workspace_nodes \
                     (id, kind, parent_id, rank, title, created_at, updated_at) \
                     VALUES (?1, 'note', ?2, ?3, ?4, ?5, ?5)",
                    params![id, placement.parent_id, rank, title, at],
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "INSERT INTO documents \
                     (note_id, document_json, markdown, revision, word_count) \
                     VALUES (?1, ?2, ?3, 1, ?4)",
                    params![
                        id,
                        document_json.to_string(),
                        markdown,
                        count_words(markdown)
                    ],
                )
                .map_err(backend)?;
            replace_fts(transaction, id, title, markdown)?;
            replace_references(transaction, id, document_json, provenance)?;
            enqueue_history(transaction, id, 1, markdown, *at, provenance)?;
            if provenance == HistoryProvenance::Remote {
                resolve_dangling_references(transaction, id)?;
            }
            revisions.push(EntityRevision {
                id: id.clone(),
                revision: 1,
            });
            record_rank_change(rank_changes, id, &placement.parent_id, rank);
        }
        WorkspaceOperation::RenameNode { id, title, at } => {
            require_node_for(transaction, id, provenance)?;
            let changed = transaction
                .execute(
                    "UPDATE workspace_nodes SET title = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, title, at],
                )
                .map_err(backend)?;
            require_changed(changed, id)?;
            let rename_sql = if fts_keyed_by_document_rowid(transaction)? {
                "UPDATE documents_fts SET title = ?2 \
                 WHERE rowid = (SELECT rowid FROM documents WHERE note_id = ?1)"
            } else {
                "UPDATE documents_fts SET title = ?2 WHERE note_id = ?1"
            };
            transaction
                .execute(rename_sql, params![id, title])
                .map_err(backend)?;
        }
        WorkspaceOperation::SetNoteCover {
            note_id,
            image_id,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            let previous_image_id = transaction
                .query_row(
                    "SELECT cover_image_id FROM workspace_nodes WHERE id = ?1",
                    [note_id],
                    |row| row.get::<_, Option<String>>(0),
                )
                .map_err(backend)?;
            if let Some(image_id) = image_id {
                let owned = transaction
                    .query_row(
                        "SELECT 1 FROM note_images WHERE id = ?1 AND note_id = ?2",
                        params![image_id, note_id],
                        |_| Ok(()),
                    )
                    .optional()
                    .map_err(backend)?;
                if owned.is_none() {
                    return Err(StorageError::InvalidOperation(
                        "cover image must belong to the note".into(),
                    ));
                }
            }
            transaction
                .execute(
                    "UPDATE workspace_nodes \
                     SET cover_image_id = ?2, \
                         cover_gradient = NULL, \
                         cover_full_width = CASE WHEN ?2 IS NULL THEN 0 ELSE cover_full_width END, \
                         cover_position_x = 50, \
                         cover_position_y = 50, \
                         cover_zoom = 1, \
                         updated_at = ?3 \
                     WHERE id = ?1",
                    params![note_id, image_id, at],
                )
                .map_err(backend)?;
            if previous_image_id.as_ref() != image_id.as_ref() {
                detach_unreferenced_cover(transaction, note_id, previous_image_id)?;
            }
        }
        WorkspaceOperation::SetNoteCoverGradient {
            note_id,
            gradient,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            let previous_image_id = transaction
                .query_row(
                    "SELECT cover_image_id FROM workspace_nodes WHERE id = ?1",
                    [note_id],
                    |row| row.get::<_, Option<String>>(0),
                )
                .map_err(backend)?;
            transaction
                .execute(
                    "UPDATE workspace_nodes \
                     SET cover_gradient = ?2, \
                         cover_image_id = NULL, \
                         cover_full_width = CASE WHEN ?2 IS NULL THEN 0 ELSE cover_full_width END, \
                         cover_position_x = 50, \
                         cover_position_y = 50, \
                         cover_zoom = 1, \
                         updated_at = ?3 \
                     WHERE id = ?1",
                    params![note_id, gradient, at],
                )
                .map_err(backend)?;
            detach_unreferenced_cover(transaction, note_id, previous_image_id)?;
        }
        WorkspaceOperation::SetNoteCoverFullWidth {
            note_id,
            full_width,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            if *full_width {
                let has_cover = transaction
                    .query_row(
                        "SELECT cover_image_id IS NOT NULL OR cover_gradient IS NOT NULL \
                         FROM workspace_nodes WHERE id = ?1",
                        [note_id],
                        |row| row.get::<_, bool>(0),
                    )
                    .map_err(backend)?;
                if !has_cover {
                    return Err(StorageError::InvalidOperation(
                        "full-width cover requires a cover".into(),
                    ));
                }
            }
            transaction
                .execute(
                    "UPDATE workspace_nodes SET cover_full_width = ?2, updated_at = ?3 WHERE id = ?1",
                    params![note_id, full_width, at],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetNoteCoverTransform {
            note_id,
            position_x,
            position_y,
            zoom,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            let has_cover = transaction
                .query_row(
                    "SELECT cover_image_id IS NOT NULL FROM workspace_nodes WHERE id = ?1",
                    [note_id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(backend)?;
            if !has_cover {
                return Err(StorageError::InvalidOperation(
                    "cover transform requires a cover image".into(),
                ));
            }
            transaction
                .execute(
                    "UPDATE workspace_nodes \
                     SET cover_position_x = ?2, cover_position_y = ?3, cover_zoom = ?4, \
                         updated_at = ?5 \
                     WHERE id = ?1",
                    params![note_id, position_x, position_y, zoom, at],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetNodePinned { id, pinned, at } => {
            require_node_for(transaction, id, provenance)?;
            let pinned_at = pinned.then_some(*at);
            let changed = transaction
                .execute(
                    "UPDATE workspace_nodes SET pinned_at = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, pinned_at, at],
                )
                .map_err(backend)?;
            require_changed(changed, id)?;
        }
        WorkspaceOperation::SetNodeLocked { id, locked, at } => {
            require_node_for(transaction, id, provenance)?;
            set_node_locked(transaction, id, *locked, *at, key, revisions)?;
        }
        WorkspaceOperation::SaveSealedDocument {
            note_id,
            sealed,
            expected_revision,
            at,
        } => {
            require_note_for(transaction, note_id, provenance)?;
            save_sealed_document(
                transaction,
                note_id,
                sealed,
                *expected_revision,
                *at,
                revisions,
            )?;
        }
        WorkspaceOperation::ConfigureNoteLock { lock: config, .. } => {
            if let Some(existing) = lock::read_lock(transaction)?
                && existing.config.key_id != config.key_id
                && lock::locked_node_count(transaction)? > 0
            {
                return Err(StorageError::InvalidOperation(
                    "another note lock already protects notes in this workspace".into(),
                ));
            }
            lock::write_lock_config(transaction, config)?;
        }
        WorkspaceOperation::RemoveNoteLock { .. } => {
            if lock::locked_node_count(transaction)? > 0 {
                return Err(StorageError::InvalidOperation(
                    "unlock every locked note before removing the note lock".into(),
                ));
            }
            lock::delete_lock(transaction)?;
        }
        WorkspaceOperation::MoveNode { id, placement, at } => {
            require_node_for(transaction, id, provenance)?;
            require_parent_folder(transaction, placement.parent_id.as_deref(), provenance)?;
            let placement = &effective_placement(transaction, placement, provenance)?;
            require_acyclic_parent(transaction, id, placement.parent_id.as_deref())?;
            let rank = allocate_rank(transaction, id, placement, rank_changes)?;
            let changed = transaction
                .execute(
                    "UPDATE workspace_nodes \
                     SET parent_id = ?2, rank = ?3, updated_at = ?4 \
                     WHERE id = ?1",
                    params![id, placement.parent_id, rank, at],
                )
                .map_err(backend)?;
            require_changed(changed, id)?;
            record_rank_change(rank_changes, id, &placement.parent_id, rank);
        }
        WorkspaceOperation::SaveDocument {
            note_id,
            document_json,
            markdown,
            word_count,
            expected_revision,
            at,
        } => {
            save_document(
                transaction,
                note_id,
                document_json,
                markdown,
                *word_count,
                *expected_revision,
                *at,
                provenance,
                key,
                revisions,
            )?;
        }
        WorkspaceOperation::TrashSubtree { root_id, at } => {
            require_node_for(transaction, root_id, provenance)?;
            clear_active_note_in_subtree(transaction, root_id)?;
            let changed = transaction
                .execute(
                    "UPDATE workspace_nodes SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
                    params![root_id, at],
                )
                .map_err(backend)?;
            require_changed(changed, root_id)?;
        }
        WorkspaceOperation::RestoreSubtree {
            root_id,
            placement,
            at,
        } => {
            if provenance == HistoryProvenance::Local {
                require_directly_trashed(transaction, root_id)?;
            } else {
                require_node_for(transaction, root_id, provenance)?;
            }
            require_parent_folder(transaction, placement.parent_id.as_deref(), provenance)?;
            let placement = &effective_placement(transaction, placement, provenance)?;
            require_acyclic_parent(transaction, root_id, placement.parent_id.as_deref())?;
            let rank = allocate_rank(transaction, root_id, placement, rank_changes)?;
            let changed = transaction
                .execute(
                    "UPDATE workspace_nodes \
                     SET deleted_at = NULL, parent_id = ?2, rank = ?3, updated_at = ?4 \
                     WHERE id = ?1",
                    params![root_id, placement.parent_id, rank, at],
                )
                .map_err(backend)?;
            require_changed(changed, root_id)?;
            record_rank_change(rank_changes, root_id, &placement.parent_id, rank);
        }
        WorkspaceOperation::PurgeSubtree {
            root_id,
            trashed_before,
        } => {
            require_directly_trashed(transaction, root_id)?;
            let newest_trash = transaction
                .query_row(
                    "WITH RECURSIVE subtree(id) AS (\
                         SELECT id FROM workspace_nodes WHERE id = ?1 \
                         UNION ALL \
                         SELECT child.id FROM workspace_nodes child \
                         JOIN subtree parent ON child.parent_id = parent.id\
                     ) \
                     SELECT MAX(deleted_at) FROM workspace_nodes \
                     WHERE id IN (SELECT id FROM subtree)",
                    [root_id],
                    |row| row.get::<_, Option<i64>>(0),
                )
                .map_err(backend)?
                .ok_or_else(|| StorageError::NotFound(root_id.clone()))?;
            if newest_trash > *trashed_before {
                return Err(StorageError::InvalidOperation(format!(
                    "subtree {root_id} contains trash newer than retention cutoff {trashed_before}"
                )));
            }
            clear_active_note_in_subtree(transaction, root_id)?;
            let subtree_ids = {
                let mut statement = transaction
                    .prepare(
                        "WITH RECURSIVE subtree(id) AS (\
                             SELECT id FROM workspace_nodes WHERE id = ?1 \
                             UNION ALL \
                             SELECT child.id FROM workspace_nodes child \
                             JOIN subtree parent ON child.parent_id = parent.id\
                         ) \
                         SELECT id FROM subtree ORDER BY id",
                    )
                    .map_err(backend)?;
                statement
                    .query_map([root_id], |row| row.get::<_, String>(0))
                    .map_err(backend)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(backend)?
            };
            for id in &subtree_ids {
                insert_terminal_tombstone(transaction, "node", id, "", Some(root_id))?;
            }
            detach_tasks(
                transaction,
                "source_note_id IN (\
                     WITH RECURSIVE subtree(id) AS (\
                         SELECT id FROM workspace_nodes WHERE id = ?1 \
                         UNION ALL \
                         SELECT child.id FROM workspace_nodes child \
                         JOIN subtree parent ON child.parent_id = parent.id\
                     ) SELECT id FROM subtree)",
                &[&root_id],
                *trashed_before,
            )?;
            purge_annotations_for_notes(transaction, &subtree_ids)?;
            let purge_fts_sql = if fts_keyed_by_document_rowid(transaction)? {
                "WITH RECURSIVE subtree(id) AS (\
                     SELECT id FROM workspace_nodes WHERE id = ?1 \
                     UNION ALL \
                     SELECT child.id FROM workspace_nodes child \
                     JOIN subtree parent ON child.parent_id = parent.id\
                 ) \
                 DELETE FROM documents_fts WHERE rowid IN (\
                     SELECT documents.rowid FROM documents \
                     WHERE documents.note_id IN (SELECT id FROM subtree)\
                 )"
            } else {
                "WITH RECURSIVE subtree(id) AS (\
                     SELECT id FROM workspace_nodes WHERE id = ?1 \
                     UNION ALL \
                     SELECT child.id FROM workspace_nodes child \
                     JOIN subtree parent ON child.parent_id = parent.id\
                 ) \
                 DELETE FROM documents_fts WHERE note_id IN (SELECT id FROM subtree)"
            };
            transaction
                .execute(purge_fts_sql, [root_id])
                .map_err(backend)?;
            let changed = transaction
                .execute(
                    "WITH RECURSIVE subtree(id) AS (\
                         SELECT id FROM workspace_nodes WHERE id = ?1 \
                         UNION ALL \
                         SELECT child.id FROM workspace_nodes child \
                         JOIN subtree parent ON child.parent_id = parent.id\
                     ) \
                     DELETE FROM workspace_nodes WHERE id IN (SELECT id FROM subtree)",
                    [root_id],
                )
                .map_err(backend)?;
            require_changed(changed, root_id)?;
        }
        WorkspaceOperation::SetActiveNote { note_id } => {
            if let Some(id) = note_id {
                require_note(transaction, id)?;
            }
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('active_note_id', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(note_id).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::UpdateSettings { settings } => {
            let mut settings = settings.clone();
            let stored = read_settings(transaction)?;
            for key in REPLICATED_SETTING_EXTENSIONS {
                match stored.extensions.get(key) {
                    Some(value) => {
                        settings.extensions.insert(key.into(), value.clone());
                    }
                    None => {
                        settings.extensions.remove(key);
                    }
                }
            }
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(&settings).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetMathMacros { macros } => {
            let mut settings = read_settings(transaction)?;
            settings.extensions.insert(
                "mathMacros".into(),
                serde_json::to_value(macros).map_err(json_backend)?,
            );
            transaction
                .execute(
                    "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    [serde_json::to_string(&settings).map_err(json_backend)?],
                )
                .map_err(backend)?;
        }
        WorkspaceOperation::SetDatabaseView { folder_id, view } => {
            let mut settings = read_settings(transaction)?;
            let folders = database_view_folders(transaction, &settings, folder_id.as_deref())?;
            if let Some(merged) = merge_database_view(
                settings.extensions.get(DATABASE_VIEWS_EXTENSION),
                folder_id.as_deref(),
                view.as_ref(),
                |id| folders.contains(id),
            ) {
                settings
                    .extensions
                    .insert(DATABASE_VIEWS_EXTENSION.into(), merged);
                transaction
                    .execute(
                        "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1) \
                         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                        [serde_json::to_string(&settings).map_err(json_backend)?],
                    )
                    .map_err(backend)?;
            }
        }
        WorkspaceOperation::AttachImage { image } => {
            require_note_for(transaction, &image.note_id, provenance)?;
            transaction
                .execute(
                    "INSERT INTO note_images \
                     (id, note_id, content_hash, mime_type, byte_size, width, height, created_at) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        image.id,
                        image.note_id,
                        image.content_hash,
                        image.mime_type,
                        image.byte_size,
                        image.width,
                        image.height,
                        image.created_at
                    ],
                )
                .map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
        }
        WorkspaceOperation::SetMediaMetadata { metadata } => {
            if metadata.is_empty() {
                transaction
                    .execute(
                        "DELETE FROM media_metadata WHERE content_hash = ?1",
                        [&metadata.content_hash],
                    )
                    .map_err(backend)?;
            } else {
                transaction
                    .execute(
                        "INSERT INTO media_metadata (content_hash, name, alt, folder, updated_at) \
                         VALUES (?1, ?2, ?3, ?4, ?5) \
                         ON CONFLICT(content_hash) DO UPDATE SET \
                         name = excluded.name, alt = excluded.alt, folder = excluded.folder, \
                         updated_at = excluded.updated_at",
                        params![
                            metadata.content_hash,
                            metadata.name.trim(),
                            metadata.alt.trim(),
                            metadata.folder.trim(),
                            metadata.updated_at
                        ],
                    )
                    .map_err(backend)?;
            }
        }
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
                     updated_at = ?9 WHERE id = ?1",
                    params![
                        task.id,
                        task.title,
                        task.status.as_str(),
                        task.priority.as_str(),
                        task.due_date,
                        task.description,
                        serde_json::to_string(&task.tag_ids).map_err(json_backend)?,
                        serde_json::to_string(&task.assignee_ids).map_err(json_backend)?,
                        task.updated_at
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
        WorkspaceOperation::CreateAnnotation { annotation } => {
            require_note_for(transaction, &annotation.note_id, provenance)?;
            transaction
                .execute(
                    "INSERT INTO note_annotations \
                     (id, note_id, status, anchor_text, created_at, resolved_at) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        annotation.id,
                        annotation.note_id,
                        annotation.status.as_str(),
                        annotation.anchor_text,
                        annotation.created_at,
                        annotation.resolved_at
                    ],
                )
                .map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
            for comment in &annotation.comments {
                insert_annotation_comment(transaction, &annotation.id, comment)?;
            }
        }
        WorkspaceOperation::AddAnnotationComment {
            annotation_id,
            comment,
        } => {
            require_annotation(transaction, annotation_id)?;
            insert_annotation_comment(transaction, annotation_id, comment)?;
        }
        WorkspaceOperation::UpdateAnnotationComment {
            annotation_id,
            comment_id,
            body_markdown,
            updated_at,
        } => {
            require_annotation(transaction, annotation_id)?;
            let changed = transaction
                .execute(
                    "UPDATE note_annotation_comments SET body_markdown = ?3, updated_at = ?4 \
                     WHERE id = ?1 AND annotation_id = ?2",
                    params![comment_id, annotation_id, body_markdown, updated_at],
                )
                .map_err(backend)?;
            require_changed(changed, comment_id)?;
        }
        WorkspaceOperation::DeleteAnnotationComment {
            annotation_id,
            comment_id,
        } => {
            let changed = transaction
                .execute(
                    "DELETE FROM note_annotation_comments WHERE id = ?1 AND annotation_id = ?2",
                    params![comment_id, annotation_id],
                )
                .map_err(backend)?;
            require_changed(changed, comment_id)?;
        }
        WorkspaceOperation::ResolveAnnotation { id, at } => {
            let changed = transaction
                .execute(
                    "UPDATE note_annotations SET status = 'resolved', resolved_at = ?2 \
                     WHERE id = ?1",
                    params![id, at],
                )
                .map_err(backend)?;
            require_changed(changed, id)?;
        }
        WorkspaceOperation::ReopenAnnotation { id } => {
            let changed = transaction
                .execute(
                    "UPDATE note_annotations SET status = 'open', resolved_at = NULL \
                     WHERE id = ?1",
                    [id],
                )
                .map_err(backend)?;
            require_changed(changed, id)?;
        }
        WorkspaceOperation::DeleteAnnotation { id } => {
            transaction
                .execute(
                    "DELETE FROM note_annotation_comments WHERE annotation_id = ?1",
                    [id],
                )
                .map_err(backend)?;
            let changed = transaction
                .execute("DELETE FROM note_annotations WHERE id = ?1", [id])
                .map_err(backend)?;
            require_changed(changed, id)?;
            insert_terminal_tombstone(transaction, "annotation", id, "", None)?;
        }
        WorkspaceOperation::SetPrompt { prompt } => {
            upsert_prompt(transaction, prompt)?;
        }
        WorkspaceOperation::DeletePrompt { id } => {
            require_changed(
                transaction
                    .execute("DELETE FROM workspace_prompts WHERE id = ?1", [id])
                    .map_err(backend)?,
                id,
            )?;
            insert_terminal_tombstone(transaction, "prompt", id, "", None)?;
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

/// A prompt shadowing a built-in claims that built-in exclusively. The unique
/// index enforces it, but the collision is reported here so the caller learns
/// which built-in is already customised instead of a bare constraint failure.
fn upsert_prompt(
    transaction: &Transaction<'_>,
    prompt: &WorkspacePrompt,
) -> Result<(), StorageError> {
    if let Some(built_in_id) = &prompt.built_in_id {
        let conflicting = transaction
            .query_row(
                "SELECT id FROM workspace_prompts WHERE built_in_id = ?1 AND id <> ?2",
                params![built_in_id, prompt.id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(backend)?;
        if let Some(conflicting) = conflicting {
            return Err(StorageError::InvalidOperation(format!(
                "built-in prompt {built_in_id} is already customised by prompt {conflicting}"
            )));
        }
    }
    let existing_built_in = transaction
        .query_row(
            "SELECT built_in_id FROM workspace_prompts WHERE id = ?1",
            [&prompt.id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(backend)?;
    if let Some(existing_built_in) = existing_built_in
        && existing_built_in != prompt.built_in_id
    {
        return Err(StorageError::InvalidOperation(format!(
            "prompt {} cannot change which built-in it shadows",
            prompt.id
        )));
    }
    transaction
        .execute(
            "INSERT INTO workspace_prompts \
             (id, name, system_prompt, input_shape, temperature_millis, max_output_bytes, \
              built_in_id, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) \
             ON CONFLICT(id) DO UPDATE SET \
                name = excluded.name, \
                system_prompt = excluded.system_prompt, \
                input_shape = excluded.input_shape, \
                temperature_millis = excluded.temperature_millis, \
                max_output_bytes = excluded.max_output_bytes, \
                updated_at = excluded.updated_at",
            params![
                prompt.id,
                prompt.name,
                prompt.system_prompt,
                prompt.input_shape.as_str(),
                prompt.parameters.temperature_millis,
                prompt.parameters.max_output_bytes,
                prompt.built_in_id,
                prompt.created_at,
                prompt.updated_at
            ],
        )
        .map_err(backend)?;
    Ok(())
}

/// A thread outlives its anchor text but not its note. Tasks detach and
/// survive a purge because they carry their own title and status; a thread is
/// only ever a comment on words that no longer exist, so it is tombstoned with
/// the note rather than left pointing at nothing.
fn purge_annotations_for_notes(
    transaction: &Transaction<'_>,
    note_ids: &[String],
) -> Result<(), StorageError> {
    for note_id in note_ids {
        let annotation_ids = {
            let mut statement = transaction
                .prepare("SELECT id FROM note_annotations WHERE note_id = ?1 ORDER BY id")
                .map_err(backend)?;
            statement
                .query_map([note_id], |row| row.get::<_, String>(0))
                .map_err(backend)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(backend)?
        };
        for annotation_id in &annotation_ids {
            transaction
                .execute(
                    "DELETE FROM note_annotation_comments WHERE annotation_id = ?1",
                    [annotation_id],
                )
                .map_err(backend)?;
            insert_terminal_tombstone(transaction, "annotation", annotation_id, "", None)?;
        }
        transaction
            .execute("DELETE FROM note_annotations WHERE note_id = ?1", [note_id])
            .map_err(backend)?;
    }
    Ok(())
}

fn require_annotation(transaction: &Transaction<'_>, id: &str) -> Result<(), StorageError> {
    let exists: bool = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM note_annotations WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)?;
    if exists {
        return Ok(());
    }
    Err(StorageError::NotFound(id.to_string()))
}

fn insert_annotation_comment(
    transaction: &Transaction<'_>,
    annotation_id: &str,
    comment: &AnnotationComment,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO note_annotation_comments \
             (id, annotation_id, body_markdown, author_id, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                comment.id,
                annotation_id,
                comment.body_markdown,
                comment.author_id,
                comment.created_at,
                comment.updated_at
            ],
        )
        .map_err(|error| StorageError::AlreadyExists(error.to_string()))?;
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
              created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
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
                task.updated_at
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

/// A remote document write lands on a trashed note too: trash is a tree fact
/// that every device already agrees on, and the body must converge regardless
/// of where the note sits. Local writes keep requiring an available note.
#[allow(clippy::too_many_arguments)]
fn save_document(
    transaction: &Transaction<'_>,
    note_id: &str,
    document_json: &serde_json::Value,
    markdown: &str,
    word_count: i64,
    expected_revision: i64,
    at: i64,
    provenance: HistoryProvenance,
    key: Option<&ContentKey>,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    require_note_for(transaction, note_id, provenance)?;
    if lock::node_locked(transaction, note_id)? {
        let Some(key) = key else {
            return Err(StorageError::InvalidOperation(format!(
                "note {note_id} is locked and this device does not hold the lock key"
            )));
        };
        let body = skriuw_domain::LockedDocumentBody {
            document_json: document_json.clone(),
            markdown: markdown.to_owned(),
            word_count,
        };
        let sealed = seal_document(key, note_id, &body)?;
        return save_sealed_document(
            transaction,
            note_id,
            &sealed,
            expected_revision,
            at,
            revisions,
        );
    }
    let next_revision = expected_revision.saturating_add(1);
    let changed = transaction
        .prepare_cached(
            "UPDATE documents \
             SET document_json = ?2, markdown = ?3, revision = ?4, word_count = ?5, \
                 sealed_body = NULL, sealed_nonce = NULL, sealed_key_id = NULL \
             WHERE note_id = ?1 AND revision = ?6",
        )
        .map_err(backend)?
        .execute(params![
            note_id,
            document_json.to_string(),
            markdown,
            next_revision,
            word_count,
            expected_revision
        ])
        .map_err(backend)?;
    if changed == 0 {
        let current = current_revision(transaction, note_id)?;
        return Err(StorageError::RevisionConflict {
            id: note_id.to_string(),
            expected: expected_revision,
            current,
        });
    }
    transaction
        .prepare_cached("UPDATE workspace_nodes SET updated_at = ?2 WHERE id = ?1")
        .map_err(backend)?
        .execute(params![note_id, at])
        .map_err(backend)?;
    let title = node_title(transaction, note_id)?;
    replace_fts(transaction, note_id, &title, markdown)?;
    replace_references(transaction, note_id, document_json, provenance)?;
    prune_detached_images(transaction, note_id, document_json)?;
    reconcile_note_tasks(transaction, note_id, document_json, at)?;
    enqueue_history(
        transaction,
        note_id,
        next_revision,
        markdown,
        at,
        provenance,
    )?;
    revisions.push(EntityRevision {
        id: note_id.to_string(),
        revision: next_revision,
    });
    Ok(())
}

/// Writes a locked note's body as ciphertext and removes every plaintext
/// projection of it. Images stay attached: pruning them would need the body.
fn save_sealed_document(
    transaction: &Transaction<'_>,
    note_id: &str,
    sealed: &skriuw_domain::SealedPayload,
    expected_revision: i64,
    at: i64,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    let next_revision = expected_revision.saturating_add(1);
    let changed = write_sealed_body(
        transaction,
        note_id,
        sealed,
        next_revision,
        expected_revision,
    )?;
    if changed == 0 {
        let current = current_revision(transaction, note_id)?;
        return Err(StorageError::RevisionConflict {
            id: note_id.to_string(),
            expected: expected_revision,
            current,
        });
    }
    transaction
        .execute(
            "UPDATE workspace_nodes SET updated_at = ?2 WHERE id = ?1",
            params![note_id, at],
        )
        .map_err(backend)?;
    scrub_note_projections(transaction, note_id)?;
    revisions.push(EntityRevision {
        id: note_id.to_string(),
        revision: next_revision,
    });
    Ok(())
}

/// Flags a node and, for a folder, everything under it. Locking requires each
/// covered note to be sealed already, or a key to seal it with now; a device
/// that has neither refuses rather than flagging plaintext as locked.
fn set_node_locked(
    transaction: &Transaction<'_>,
    id: &str,
    locked: bool,
    at: i64,
    key: Option<&ContentKey>,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    let nodes = subtree_nodes(transaction, id)?;
    let locked_at = locked.then_some(at);
    for (node_id, _) in &nodes {
        transaction
            .execute(
                "UPDATE workspace_nodes SET locked_at = ?2, updated_at = ?3 WHERE id = ?1",
                params![node_id, locked_at, at],
            )
            .map_err(backend)?;
    }
    if !locked {
        return Ok(());
    }
    for (note_id, kind) in &nodes {
        if *kind != NodeKind::Note {
            continue;
        }
        if let Some((body, revision)) = lock::plaintext_body(transaction, note_id)? {
            let Some(key) = key else {
                return Err(StorageError::InvalidOperation(format!(
                    "note {note_id} still has a readable body and this device does not hold the lock key"
                )));
            };
            let sealed = seal_document(key, note_id, &body)?;
            save_sealed_document(transaction, note_id, &sealed, revision, at, revisions)?;
        }
        discard_pending_history(transaction, note_id)?;
    }
    Ok(())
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

/// Records terminal identity intent for a deleted entity so a delayed remote
/// operation cannot resurrect it. First deletion provenance wins; replays are
/// idempotent.
pub(crate) fn insert_terminal_tombstone(
    transaction: &Transaction<'_>,
    entity_kind: &str,
    entity_id: &str,
    scope_id: &str,
    root_id: Option<&str>,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT OR IGNORE INTO sync_tombstones(\
                entity_kind, entity_id, scope_id, root_id, created_at\
             ) VALUES (?1, ?2, ?3, ?4, CAST(unixepoch('subsec') * 1000 AS INTEGER))",
            params![entity_kind, entity_id, scope_id, root_id],
        )
        .map_err(backend)?;
    Ok(())
}

fn touch_note(transaction: &Transaction<'_>, note_id: &str, at: i64) -> Result<(), StorageError> {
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

fn prune_detached_images(
    transaction: &Transaction<'_>,
    note_id: &str,
    document: &serde_json::Value,
) -> Result<(), StorageError> {
    let live = skriuw_domain::document_image_ids(document);
    let cover_image_id = transaction
        .prepare_cached("SELECT cover_image_id FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?
        .query_row([note_id], |row| row.get::<_, Option<String>>(0))
        .map_err(backend)?;
    let stored = {
        let mut statement = transaction
            .prepare_cached("SELECT id FROM note_images WHERE note_id = ?1")
            .map_err(backend)?;
        statement
            .query_map([note_id], |row| row.get::<_, String>(0))
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?
    };
    for id in stored {
        if !live.contains(&id) && cover_image_id.as_deref() != Some(id.as_str()) {
            transaction
                .execute("DELETE FROM note_images WHERE id = ?1", [&id])
                .map_err(backend)?;
        }
    }
    Ok(())
}

struct RankedSibling {
    id: String,
    rank: i64,
}

fn allocate_rank(
    transaction: &Transaction<'_>,
    node_id: &str,
    placement: &NodePlacement,
    rank_changes: &mut BTreeMap<String, NodeRankChange>,
) -> Result<i64, StorageError> {
    let (left, right) = placement_neighbors(transaction, node_id, placement)?;
    if let Some(rank) = rank_between(left, right) {
        return Ok(rank);
    }

    let siblings = load_active_siblings(transaction, node_id, &placement.parent_id)?;
    let insertion_index = match &placement.position {
        NodePosition::First => 0,
        NodePosition::Last => siblings.len(),
        NodePosition::Before { anchor_id } => siblings
            .iter()
            .position(|sibling| sibling.id == *anchor_id)
            .ok_or_else(|| StorageError::NotFound(anchor_id.clone()))?,
        NodePosition::After { anchor_id } => {
            siblings
                .iter()
                .position(|sibling| sibling.id == *anchor_id)
                .ok_or_else(|| StorageError::NotFound(anchor_id.clone()))?
                + 1
        }
    };

    let mut target_rank = None;
    for final_index in 0..=siblings.len() {
        let rank = i64::try_from(final_index + 1)
            .ok()
            .and_then(|position| position.checked_mul(NODE_RANK_GAP))
            .ok_or_else(|| StorageError::InvalidOperation("sibling rank range exhausted".into()))?;
        if final_index == insertion_index {
            target_rank = Some(rank);
            continue;
        }
        let sibling_index = if final_index < insertion_index {
            final_index
        } else {
            final_index - 1
        };
        let sibling = &siblings[sibling_index];
        if sibling.rank == rank {
            continue;
        }
        transaction
            .execute(
                "UPDATE workspace_nodes SET rank = ?2 WHERE id = ?1",
                params![sibling.id, rank],
            )
            .map_err(backend)?;
        record_rank_change(rank_changes, &sibling.id, &placement.parent_id, rank);
    }
    target_rank
        .ok_or_else(|| StorageError::InvalidOperation("node placement could not be ranked".into()))
}

fn placement_neighbors(
    transaction: &Transaction<'_>,
    node_id: &str,
    placement: &NodePlacement,
) -> Result<(Option<i64>, Option<i64>), StorageError> {
    match &placement.position {
        NodePosition::First => {
            let right = transaction
                .query_row(
                    "SELECT rank FROM workspace_nodes \
                     WHERE parent_id IS ?1 AND deleted_at IS NULL AND id <> ?2 \
                     ORDER BY rank, id LIMIT 1",
                    params![placement.parent_id, node_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(backend)?;
            Ok((None, right))
        }
        NodePosition::Last => {
            let left = transaction
                .query_row(
                    "SELECT rank FROM workspace_nodes \
                     WHERE parent_id IS ?1 AND deleted_at IS NULL AND id <> ?2 \
                     ORDER BY rank DESC, id DESC LIMIT 1",
                    params![placement.parent_id, node_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(backend)?;
            Ok((left, None))
        }
        NodePosition::Before { anchor_id } => {
            let anchor = require_placement_anchor(transaction, placement, anchor_id)?;
            let left = transaction
                .query_row(
                    "SELECT rank FROM workspace_nodes \
                     WHERE parent_id IS ?1 AND deleted_at IS NULL AND id <> ?2 \
                     AND (rank < ?3 OR (rank = ?3 AND id < ?4)) \
                     ORDER BY rank DESC, id DESC LIMIT 1",
                    params![placement.parent_id, node_id, anchor.rank, anchor.id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(backend)?;
            Ok((left, Some(anchor.rank)))
        }
        NodePosition::After { anchor_id } => {
            let anchor = require_placement_anchor(transaction, placement, anchor_id)?;
            let right = transaction
                .query_row(
                    "SELECT rank FROM workspace_nodes \
                     WHERE parent_id IS ?1 AND deleted_at IS NULL AND id <> ?2 \
                     AND (rank > ?3 OR (rank = ?3 AND id > ?4)) \
                     ORDER BY rank, id LIMIT 1",
                    params![placement.parent_id, node_id, anchor.rank, anchor.id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(backend)?;
            Ok((Some(anchor.rank), right))
        }
    }
}

fn require_placement_anchor(
    transaction: &Transaction<'_>,
    placement: &NodePlacement,
    anchor_id: &str,
) -> Result<RankedSibling, StorageError> {
    require_available_node(transaction, anchor_id)?;
    let (parent_id, rank) = transaction
        .query_row(
            "SELECT parent_id, rank FROM workspace_nodes WHERE id = ?1",
            [anchor_id],
            |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, i64>(1)?)),
        )
        .map_err(backend)?;
    if parent_id != placement.parent_id {
        return Err(StorageError::InvalidOperation(format!(
            "anchor {anchor_id} is not a child of the requested parent"
        )));
    }
    Ok(RankedSibling {
        id: anchor_id.into(),
        rank,
    })
}

fn load_active_siblings(
    transaction: &Transaction<'_>,
    node_id: &str,
    parent_id: &Option<String>,
) -> Result<Vec<RankedSibling>, StorageError> {
    let mut statement = transaction
        .prepare_cached(
            "SELECT id, rank FROM workspace_nodes \
             WHERE parent_id IS ?1 AND deleted_at IS NULL AND id <> ?2 \
             ORDER BY rank, id",
        )
        .map_err(backend)?;
    statement
        .query_map(params![parent_id, node_id], |row| {
            Ok(RankedSibling {
                id: row.get(0)?,
                rank: row.get(1)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

fn rank_between(left: Option<i64>, right: Option<i64>) -> Option<i64> {
    match (left, right) {
        (None, None) => Some(NODE_RANK_GAP),
        (None, Some(right)) => right.checked_sub(NODE_RANK_GAP),
        (Some(left), None) => left.checked_add(NODE_RANK_GAP),
        (Some(left), Some(right)) => {
            let distance = i128::from(right) - i128::from(left);
            (distance > 1).then(|| {
                i64::try_from(i128::from(left) + distance / 2)
                    .expect("midpoint of two i64 ranks must fit i64")
            })
        }
    }
}

fn record_rank_change(
    rank_changes: &mut BTreeMap<String, NodeRankChange>,
    id: &str,
    parent_id: &Option<String>,
    rank: i64,
) {
    rank_changes.insert(
        id.into(),
        NodeRankChange {
            id: id.into(),
            parent_id: parent_id.clone(),
            rank,
        },
    );
}

fn require_parent_folder(
    transaction: &Transaction<'_>,
    parent_id: Option<&str>,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    let Some(parent_id) = parent_id else {
        return Ok(());
    };
    let kind = transaction
        .query_row(
            "SELECT kind FROM workspace_nodes WHERE id = ?1",
            [parent_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(backend)?;
    match kind.as_deref() {
        Some("folder")
            if provenance == HistoryProvenance::Remote
                || node_is_available(transaction, parent_id)? =>
        {
            Ok(())
        }
        Some("folder") => Err(StorageError::InvalidOperation(format!(
            "parent {parent_id} is unavailable"
        ))),
        Some(_) => Err(StorageError::InvalidOperation(format!(
            "parent {parent_id} is not a folder"
        ))),
        None => Err(StorageError::NotFound(parent_id.into())),
    }
}

fn require_acyclic_parent(
    transaction: &Transaction<'_>,
    id: &str,
    parent_id: Option<&str>,
) -> Result<(), StorageError> {
    let Some(parent_id) = parent_id else {
        return Ok(());
    };
    let creates_cycle = transaction
        .query_row(
            "WITH RECURSIVE descendants(id) AS (\
                 SELECT id FROM workspace_nodes WHERE parent_id = ?1 \
                 UNION ALL \
                 SELECT child.id FROM workspace_nodes child \
                 JOIN descendants parent ON child.parent_id = parent.id\
             ) \
             SELECT EXISTS(SELECT 1 FROM descendants WHERE id = ?2)",
            params![id, parent_id],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if creates_cycle {
        return Err(StorageError::InvalidOperation(format!(
            "moving {id} below {parent_id} would create a cycle"
        )));
    }
    Ok(())
}

/// Drops the attachment a note kept only for its cover once that cover is
/// replaced. An image the body still references stays attached, so the blob
/// keeps a live reference and the unused sweep leaves it alone.
fn detach_unreferenced_cover(
    transaction: &Transaction<'_>,
    note_id: &str,
    previous_image_id: Option<String>,
) -> Result<(), StorageError> {
    let Some(previous_image_id) = previous_image_id else {
        return Ok(());
    };
    let document_json = transaction
        .query_row(
            "SELECT document_json FROM documents WHERE note_id = ?1",
            [note_id],
            |row| row.get::<_, String>(0),
        )
        .map_err(backend)?;
    let document = serde_json::from_str(&document_json).map_err(json_backend)?;
    if !skriuw_domain::document_image_ids(&document).contains(&previous_image_id) {
        transaction
            .execute(
                "DELETE FROM note_images WHERE id = ?1",
                [&previous_image_id],
            )
            .map_err(backend)?;
    }
    Ok(())
}

/// The scopes a layout merge may keep that still name a folder: the changed
/// scope plus every stored one.
fn database_view_folders(
    transaction: &Transaction<'_>,
    settings: &WorkspaceSettings,
    folder_id: Option<&str>,
) -> Result<BTreeSet<String>, StorageError> {
    let stored = settings
        .extensions
        .get(DATABASE_VIEWS_EXTENSION)
        .and_then(|document| document.get("views"))
        .and_then(serde_json::Value::as_object);
    let candidates = stored
        .into_iter()
        .flat_map(|views| views.keys().map(String::as_str))
        .chain(folder_id);
    let mut folders = BTreeSet::new();
    for id in candidates {
        if node_kind(transaction, id)?.as_deref() == Some("folder") {
            folders.insert(id.to_owned());
        }
    }
    Ok(folders)
}

/// A remote placement names a neighbour this device may have moved, trashed
/// or purged. Sibling order is the author's hint, the parent is the fact.
fn effective_placement(
    transaction: &Transaction<'_>,
    placement: &NodePlacement,
    provenance: HistoryProvenance,
) -> Result<NodePlacement, StorageError> {
    let (NodePosition::Before { anchor_id } | NodePosition::After { anchor_id }) =
        &placement.position
    else {
        return Ok(placement.clone());
    };
    if provenance == HistoryProvenance::Local {
        return Ok(placement.clone());
    }
    let usable = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_nodes \
             WHERE id = ?1 AND parent_id IS ?2 AND deleted_at IS NULL)",
            params![anchor_id, placement.parent_id],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if usable && node_is_available(transaction, anchor_id)? {
        return Ok(placement.clone());
    }
    Ok(NodePlacement::last(placement.parent_id.clone()))
}

/// Trash is one field of a node, so a remote write to another field lands in
/// the trash as well. Local commands keep requiring an available node.
fn require_node_for(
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

fn require_note_for(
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

fn require_note(transaction: &Transaction<'_>, id: &str) -> Result<(), StorageError> {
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

fn require_available_node(transaction: &Transaction<'_>, id: &str) -> Result<String, StorageError> {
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

fn require_directly_trashed(transaction: &Transaction<'_>, id: &str) -> Result<i64, StorageError> {
    transaction
        .query_row(
            "SELECT deleted_at FROM workspace_nodes WHERE id = ?1",
            [id],
            |row| row.get::<_, Option<i64>>(0),
        )
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(id.into()))?
        .ok_or_else(|| StorageError::InvalidOperation(format!("node {id} is not trashed")))
}

fn subtree_contains(
    connection: &Connection,
    root_id: &str,
    node_id: &str,
) -> Result<bool, StorageError> {
    connection
        .query_row(
            "WITH RECURSIVE subtree(id) AS (\
                 SELECT id FROM workspace_nodes WHERE id = ?1 \
                 UNION ALL \
                 SELECT child.id FROM workspace_nodes child \
                 JOIN subtree parent ON child.parent_id = parent.id\
             ) \
             SELECT EXISTS(SELECT 1 FROM subtree WHERE id = ?2)",
            params![root_id, node_id],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn clear_active_note_in_subtree(
    transaction: &Transaction<'_>,
    root_id: &str,
) -> Result<(), StorageError> {
    let Some(active_note_id) = read_stored_active_note(transaction)? else {
        return Ok(());
    };
    if subtree_contains(transaction, root_id, &active_note_id)? {
        transaction
            .execute("DELETE FROM app_state WHERE key = 'active_note_id'", [])
            .map_err(backend)?;
    }
    Ok(())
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

fn current_revision(transaction: &Transaction<'_>, id: &str) -> Result<i64, StorageError> {
    transaction
        .prepare_cached("SELECT revision FROM documents WHERE note_id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(id.into()))
}

fn node_title(transaction: &Transaction<'_>, id: &str) -> Result<String, StorageError> {
    transaction
        .prepare_cached("SELECT title FROM workspace_nodes WHERE id = ?1")
        .map_err(backend)?
        .query_row([id], |row| row.get(0))
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(id.into()))
}

pub(crate) fn replace_fts(
    transaction: &Transaction<'_>,
    note_id: &str,
    title: &str,
    markdown: &str,
) -> Result<(), StorageError> {
    if fts_keyed_by_document_rowid(transaction)? {
        delete_fts_by_document_rowid(transaction, note_id)?;
        return insert_fts(transaction, note_id, title, markdown);
    }
    transaction
        .prepare_cached("DELETE FROM documents_fts WHERE note_id = ?1")
        .map_err(backend)?
        .execute([note_id])
        .map_err(backend)?;
    transaction
        .prepare_cached("INSERT INTO documents_fts(note_id, title, markdown) VALUES (?1, ?2, ?3)")
        .map_err(backend)?
        .execute(params![note_id, title, skriuw_domain::index_text(markdown)])
        .map_err(backend)?;
    Ok(())
}

/// The body column is named `markdown` because migration 0001 named it so and
/// an FTS5 virtual table cannot rename a column; it holds the projected text
/// of [`skriuw_domain::index_text`], not raw Markdown. The row takes the rowid
/// of the note's `documents` row, so callers either start from an empty index
/// or have removed the note's previous row first. See ADR-0041.
pub(crate) fn insert_fts(
    transaction: &Transaction<'_>,
    note_id: &str,
    title: &str,
    markdown: &str,
) -> Result<(), StorageError> {
    transaction
        .prepare_cached(
            "INSERT INTO documents_fts(rowid, note_id, title, markdown) \
             SELECT rowid, note_id, ?2, ?3 FROM documents WHERE note_id = ?1",
        )
        .map_err(backend)?
        .execute(params![note_id, title, skriuw_domain::index_text(markdown)])
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn delete_fts(transaction: &Transaction<'_>, note_id: &str) -> Result<(), StorageError> {
    if fts_keyed_by_document_rowid(transaction)? {
        return delete_fts_by_document_rowid(transaction, note_id);
    }
    transaction
        .prepare_cached("DELETE FROM documents_fts WHERE note_id = ?1")
        .map_err(backend)?
        .execute([note_id])
        .map_err(backend)?;
    Ok(())
}

fn delete_fts_by_document_rowid(
    transaction: &Transaction<'_>,
    note_id: &str,
) -> Result<(), StorageError> {
    transaction
        .prepare_cached(
            "DELETE FROM documents_fts \
             WHERE rowid = (SELECT rowid FROM documents WHERE note_id = ?1)",
        )
        .map_err(backend)?
        .execute([note_id])
        .map_err(backend)?;
    Ok(())
}

/// One history revision per editing burst: a save landing within this window
/// of a pending revision's first save updates that revision in place instead
/// of appending, and a pending revision only becomes claimable once the
/// window has elapsed. The document itself is still saved on every operation;
/// this only bounds how many restore points a burst of typing produces.
pub const HISTORY_COALESCE_WINDOW_MS: i64 = 120_000;

/// Queue one document revision for history materialization. A local save
/// coalesces into the note's newest unclaimed row only when that row is also
/// local and still inside the window; a remote or superseded row closes the
/// window so revisions from different sources never merge.
pub(crate) fn enqueue_history(
    transaction: &Transaction<'_>,
    note_id: &str,
    revision: i64,
    markdown: &str,
    created_at: i64,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    if provenance == HistoryProvenance::Local {
        let coalesced = transaction
            .prepare_cached(
                "UPDATE history_outbox SET revision = ?2, markdown = ?3 \
                 WHERE id = (\
                     SELECT id FROM history_outbox \
                     WHERE note_id = ?1 AND claimed_by IS NULL \
                     AND created_at > ?4 AND provenance = 'local' \
                     AND id = (\
                         SELECT id FROM history_outbox WHERE note_id = ?1 \
                         ORDER BY created_at DESC, id DESC LIMIT 1\
                     )\
                 )",
            )
            .map_err(backend)?
            .execute(params![
                note_id,
                revision,
                markdown,
                created_at.saturating_sub(HISTORY_COALESCE_WINDOW_MS)
            ])
            .map_err(backend)?;
        if coalesced > 0 {
            return Ok(());
        }
    }
    let next_attempt_at = match provenance {
        HistoryProvenance::Local => created_at.saturating_add(HISTORY_COALESCE_WINDOW_MS),
        HistoryProvenance::Remote | HistoryProvenance::Superseded => created_at,
    };
    transaction
        .prepare_cached(
            "INSERT INTO history_outbox(\
                id, note_id, revision, markdown, created_at, next_attempt_at, provenance\
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .map_err(backend)?
        .execute(params![
            Uuid::new_v4().to_string(),
            note_id,
            revision,
            markdown,
            created_at,
            next_attempt_at,
            provenance.as_str()
        ])
        .map_err(backend)?;
    Ok(())
}

/// Keep a document body this device did not make canonical as a history row.
/// Nothing else changes: no document row, projection, image, task, or sync
/// side effect. The row sits at the current revision, or above the newest
/// superseded row for the note when several losers arrive at one revision.
pub(crate) fn preserve_document_version(
    transaction: &Transaction<'_>,
    note_id: &str,
    markdown: &str,
    at: i64,
) -> Result<(), StorageError> {
    let revision = transaction
        .query_row(
            "SELECT MAX(documents.revision, COALESCE((\
                 SELECT MAX(revision) + 1 FROM history_outbox \
                 WHERE note_id = ?1 AND provenance = 'superseded'\
             ), 0)) FROM documents WHERE note_id = ?1",
            [note_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(backend)?
        .ok_or_else(|| StorageError::NotFound(note_id.into()))?;
    enqueue_history(
        transaction,
        note_id,
        revision,
        markdown,
        at,
        HistoryProvenance::Superseded,
    )
}

pub(crate) use skriuw_domain::count_words;

pub(crate) fn fts_query(input: &str) -> String {
    input
        .split_whitespace()
        .filter(|token| !token.is_empty())
        .map(|token| format!("\"{}\"*", token.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" AND ")
}
