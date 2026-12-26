//! Folders and notes as tree nodes: create, rename, pin, move, trash, purge.

use super::annotations::purge_annotations_for_notes;
use super::projections::{
    count_words, enqueue_history, replace_fts, replace_references, resolve_dangling_references,
};
use super::tasks::detach_tasks;
use super::{
    NODE_RANK_GAP, misrouted, node_is_available, require_available_node, require_changed,
    require_node_for,
};
use crate::error::backend;
use crate::fts_keyed_by_document_rowid;
use crate::queries::read_stored_active_note;
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use skriuw_domain::{
    EntityRevision, NodePlacement, NodePosition, NodeRankChange, WorkspaceOperation,
};
use skriuw_storage::{HistoryProvenance, StorageError};
use std::collections::BTreeMap;

pub(super) fn apply_node_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    provenance: HistoryProvenance,
    revisions: &mut Vec<EntityRevision>,
    rank_changes: &mut BTreeMap<String, NodeRankChange>,
) -> Result<(), StorageError> {
    match operation {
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
        _ => return Err(misrouted()),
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
