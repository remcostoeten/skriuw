//! Note covers, attached images and media metadata.

use super::{misrouted, require_note_for};
use crate::error::{backend, json_backend};
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::WorkspaceOperation;
use skriuw_storage::{HistoryProvenance, StorageError};

pub(super) fn apply_media_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
) -> Result<(), StorageError> {
    match operation {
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
        _ => return Err(misrouted()),
    }
    Ok(())
}

pub(super) fn prune_detached_images(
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
