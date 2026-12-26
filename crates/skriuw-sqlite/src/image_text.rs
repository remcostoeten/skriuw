//! Text recognized in attached images: a device-local projection that is never
//! synced or archived and can be rebuilt from the blobs at any time. An image
//! any locked note holds is never listed, stored or matched. See ADR-0104.

use std::collections::HashSet;

use rusqlite::{Connection, params};
use skriuw_domain::SearchHit;
use skriuw_storage::{PendingImageText, StorageError};

use crate::error::backend;

pub(crate) fn pending(connection: &Connection) -> Result<Vec<PendingImageText>, StorageError> {
    let mut statement = connection
        .prepare_cached(
            "SELECT images.content_hash, MIN(images.mime_type) \
             FROM note_images images \
             WHERE images.mime_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp') \
             AND NOT EXISTS (\
                 SELECT 1 FROM image_text WHERE image_text.content_hash = images.content_hash\
             ) \
             AND NOT EXISTS (\
                 SELECT 1 FROM note_images held \
                 JOIN workspace_nodes ON workspace_nodes.id = held.note_id \
                 WHERE held.content_hash = images.content_hash \
                 AND workspace_nodes.locked_at IS NOT NULL\
             ) \
             GROUP BY images.content_hash \
             ORDER BY MAX(images.created_at) DESC, images.content_hash",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(PendingImageText {
                content_hash: row.get(0)?,
                mime_type: row.get(1)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

/// The note may have been locked or the image removed while it was being read,
/// so both are checked again in the statement that stores the text.
pub(crate) fn save(
    connection: &Connection,
    content_hash: &str,
    text: &str,
) -> Result<(), StorageError> {
    connection
        .prepare_cached(
            "INSERT INTO image_text(content_hash, text) \
             SELECT ?1, ?2 \
             WHERE EXISTS (SELECT 1 FROM note_images WHERE content_hash = ?1) \
             AND NOT EXISTS (\
                 SELECT 1 FROM note_images held \
                 JOIN workspace_nodes ON workspace_nodes.id = held.note_id \
                 WHERE held.content_hash = ?1 AND workspace_nodes.locked_at IS NOT NULL\
             ) \
             ON CONFLICT(content_hash) DO UPDATE SET text = excluded.text",
        )
        .map_err(backend)?
        .execute(params![content_hash, text])
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn clear(connection: &Connection) -> Result<(), StorageError> {
    connection
        .execute("DELETE FROM image_text", [])
        .map_err(backend)?;
    Ok(())
}

/// Appends notes whose images match `query` after the body and title matches,
/// up to `limit` hits in total.
pub(crate) fn append_matches(
    connection: &Connection,
    query: &str,
    note_filter: Option<&str>,
    limit: usize,
    hits: &mut Vec<SearchHit>,
) -> Result<(), StorageError> {
    if hits.len() >= limit {
        return Ok(());
    }
    let mut seen = hits
        .iter()
        .map(|hit| hit.note_id.clone())
        .collect::<HashSet<_>>();
    let mut statement = connection
        .prepare_cached(
            "WITH RECURSIVE trashed(id) AS (\
                 SELECT id FROM workspace_nodes WHERE deleted_at IS NOT NULL \
                 UNION \
                 SELECT child.id FROM workspace_nodes child \
                 JOIN trashed ON child.parent_id = trashed.id\
             ), \
             image_hits AS MATERIALIZED (\
                 SELECT rowid AS id, \
                        snippet(image_text_fts, 0, '<mark>', '</mark>', '…', 24) AS snippet, \
                        bm25(image_text_fts) AS score \
                 FROM image_text_fts WHERE image_text_fts MATCH ?1\
             ) \
             SELECT workspace_nodes.id, workspace_nodes.title, image_hits.snippet \
             FROM image_hits \
             JOIN image_text ON image_text.id = image_hits.id \
             JOIN note_images ON note_images.content_hash = image_text.content_hash \
             JOIN workspace_nodes ON workspace_nodes.id = note_images.note_id \
             WHERE workspace_nodes.locked_at IS NULL \
             AND workspace_nodes.id NOT IN (SELECT id FROM trashed) \
             AND (?2 IS NULL OR workspace_nodes.id IN (SELECT value FROM json_each(?2))) \
             ORDER BY image_hits.score, workspace_nodes.id",
        )
        .map_err(backend)?;
    let mut rows = statement
        .query(params![query, note_filter])
        .map_err(backend)?;
    while hits.len() < limit {
        let Some(row) = rows.next().map_err(backend)? else {
            break;
        };
        let note_id: String = row.get(0).map_err(backend)?;
        if !seen.insert(note_id.clone()) {
            continue;
        }
        let snippet: String = row.get(2).map_err(backend)?;
        hits.push(SearchHit {
            note_id,
            title: row.get(1).map_err(backend)?,
            snippet: format!("Image text: {snippet}"),
            // Document scores are negative bm25, so zero sorts these last.
            score: 0.0,
        });
    }
    Ok(())
}
