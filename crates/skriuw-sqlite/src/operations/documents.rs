//! Note bodies, sealed bodies and the note lock.

use super::media::prune_detached_images;
use super::projections::{enqueue_history, replace_fts, replace_references};
use super::tasks::reconcile_note_tasks;
use super::{current_revision, misrouted, node_title, require_node_for, require_note_for};
use crate::error::backend;
use crate::lock;
use crate::lock::{
    discard_pending_history, scrub_note_projections, seal_document, subtree_nodes,
    write_sealed_body,
};
use rusqlite::{Transaction, params};
use skriuw_crypto::ContentKey;
use skriuw_domain::{EntityRevision, NodeKind, WorkspaceOperation};
use skriuw_storage::{HistoryProvenance, StorageError};

pub(super) fn apply_document_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
    key: Option<&ContentKey>,
    revisions: &mut Vec<EntityRevision>,
) -> Result<(), StorageError> {
    match operation {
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
        _ => return Err(misrouted()),
    }
    Ok(())
}

/// A remote document write lands on a trashed note too: trash is a tree fact
/// that every device already agrees on, and the body must converge regardless
/// of where the note sits. Local writes keep requiring an available note.
#[allow(clippy::too_many_arguments)]
pub(super) fn save_document(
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
