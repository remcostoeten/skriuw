//! Storage for the semantic search projection (ADR-0091). Triggers from
//! migration 0037 empty a note's rows when its text, title or seal changes.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use skriuw_domain::{EmbeddedChunk, EmbeddingSource, SearchHit, SemanticCoverage, similarity};
use skriuw_storage::StorageError;

use crate::{error::backend, fts_keyed_by_document_rowid};

const TRASHED: &str = "WITH RECURSIVE trashed(id) AS (\
     SELECT id FROM workspace_nodes WHERE deleted_at IS NOT NULL \
     UNION \
     SELECT child.id FROM workspace_nodes child \
     JOIN trashed ON child.parent_id = trashed.id) ";

/// The projected text of every readable note, one row per `documents` row.
/// Indexes built before ADR-0041 are not keyed by rowid and join on the id.
fn projected_text(connection: &Connection) -> Result<&'static str, StorageError> {
    Ok(if fts_keyed_by_document_rowid(connection)? {
        "documents d CROSS JOIN documents_fts f ON f.rowid = d.rowid"
    } else {
        "documents_fts f CROSS JOIN documents d ON d.note_id = f.note_id"
    })
}

fn encode_vector(vector: &[f32]) -> Vec<u8> {
    vector
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect()
}

fn decode_vector(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect()
}

pub(crate) fn awaiting(
    connection: &Connection,
    model: &str,
    limit: usize,
) -> Result<Vec<EmbeddingSource>, StorageError> {
    let source = projected_text(connection)?;
    let sql = format!(
        "{TRASHED}SELECT d.note_id, f.title, f.markdown FROM {source} \
         WHERE d.sealed_body IS NULL \
         AND d.note_id NOT IN (SELECT id FROM trashed) \
         AND NOT EXISTS (\
             SELECT 1 FROM note_embeddings e WHERE e.note_id = d.note_id AND e.model = ?1) \
         LIMIT ?2"
    );
    let mut statement = connection.prepare(&sql).map_err(backend)?;
    let rows = statement
        .query_map(params![model, limit as i64], |row| {
            Ok(EmbeddingSource {
                note_id: row.get(0)?,
                title: row.get(1)?,
                text: row.get(2)?,
            })
        })
        .map_err(backend)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(backend)
}

/// Replaces a note's rows, unless the note was sealed, edited or removed since
/// `source` was read. A note with nothing to embed stores an empty marker so it
/// leaves the queue.
pub(crate) fn store(
    connection: &mut Connection,
    model: &str,
    source: &EmbeddingSource,
    chunks: &[EmbeddedChunk],
) -> Result<bool, StorageError> {
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(backend)?;
    let from = projected_text(&transaction)?;
    let current = transaction
        .query_row(
            &format!(
                "SELECT f.title, f.markdown FROM {from} \
                 WHERE d.note_id = ?1 AND d.sealed_body IS NULL"
            ),
            [&source.note_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(backend)?;
    if current.is_none_or(|(title, text)| title != source.title || text != source.text) {
        return Ok(false);
    }
    transaction
        .execute(
            "DELETE FROM note_embeddings WHERE note_id = ?1",
            [&source.note_id],
        )
        .map_err(backend)?;
    {
        let mut insert = transaction
            .prepare(
                "INSERT INTO note_embeddings(note_id, model, chunk, snippet, vector) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(backend)?;
        if chunks.is_empty() {
            insert
                .execute(params![source.note_id, model, 0, "", Vec::<u8>::new()])
                .map_err(backend)?;
        }
        for (index, chunk) in chunks.iter().enumerate() {
            insert
                .execute(params![
                    source.note_id,
                    model,
                    index as i64,
                    chunk.snippet,
                    encode_vector(&chunk.vector)
                ])
                .map_err(backend)?;
        }
    }
    transaction.commit().map_err(backend)?;
    Ok(true)
}

/// Notes ranked by their closest piece to `query`, a unit vector.
pub(crate) fn nearest(
    connection: &Connection,
    model: &str,
    query: &[f32],
    limit: usize,
) -> Result<Vec<SearchHit>, StorageError> {
    let sql = format!(
        "{TRASHED}SELECT e.note_id, n.title, e.snippet, e.vector FROM note_embeddings e \
         JOIN workspace_nodes n ON n.id = e.note_id \
         WHERE e.model = ?1 AND e.note_id NOT IN (SELECT id FROM trashed)"
    );
    let mut statement = connection.prepare(&sql).map_err(backend)?;
    let mut rows = statement.query([model]).map_err(backend)?;
    let mut best: HashMap<String, SearchHit> = HashMap::new();
    while let Some(row) = rows.next().map_err(backend)? {
        let vector = decode_vector(&row.get::<_, Vec<u8>>(3).map_err(backend)?);
        let Some(score) = similarity(query, &vector) else {
            continue;
        };
        let score = f64::from(score);
        let note_id: String = row.get(0).map_err(backend)?;
        if best.get(&note_id).is_some_and(|hit| hit.score >= score) {
            continue;
        }
        let hit = SearchHit {
            note_id: note_id.clone(),
            title: row.get(1).map_err(backend)?,
            snippet: row.get(2).map_err(backend)?,
            score,
        };
        best.insert(note_id, hit);
    }
    let mut hits: Vec<SearchHit> = best.into_values().collect();
    hits.sort_by(|left, right| {
        right
            .score
            .total_cmp(&left.score)
            .then_with(|| left.note_id.cmp(&right.note_id))
    });
    hits.truncate(limit);
    Ok(hits)
}

pub(crate) fn coverage(
    connection: &Connection,
    model: &str,
) -> Result<SemanticCoverage, StorageError> {
    let sql = format!(
        "{TRASHED}SELECT COUNT(*), \
         COALESCE(SUM(EXISTS (\
             SELECT 1 FROM note_embeddings e WHERE e.note_id = d.note_id AND e.model = ?1)), 0) \
         FROM documents d \
         WHERE d.sealed_body IS NULL AND d.note_id NOT IN (SELECT id FROM trashed)"
    );
    connection
        .query_row(&sql, [model], |row| {
            Ok(SemanticCoverage {
                total: row.get(0)?,
                indexed: row.get(1)?,
            })
        })
        .map_err(backend)
}

pub(crate) fn clear(connection: &Connection) -> Result<(), StorageError> {
    connection
        .execute("DELETE FROM note_embeddings", [])
        .map_err(backend)?;
    Ok(())
}
