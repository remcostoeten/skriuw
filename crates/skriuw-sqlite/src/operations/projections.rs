//! Rebuildable rows kept beside a document: references, the search index and history.

use crate::error::{backend, json_backend};
use crate::fts_keyed_by_document_rowid;
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_storage::{HistoryProvenance, StorageError};
use uuid::Uuid;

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
