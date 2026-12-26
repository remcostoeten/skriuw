use skriuw_domain::{EmbeddedChunk, EmbeddingSource};

use super::*;

const MODEL: &str = "test-model";

fn workspace() -> SqliteWorkspace {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    storage
        .apply_operations(&[create_note("note-1")])
        .expect("create note");
    storage
}

fn pending(storage: &SqliteWorkspace) -> Vec<EmbeddingSource> {
    storage
        .notes_awaiting_embedding(MODEL, 8)
        .expect("pending notes")
}

fn chunk(vector: Vec<f32>) -> EmbeddedChunk {
    EmbeddedChunk {
        snippet: "piece".into(),
        vector,
    }
}

fn index(storage: &SqliteWorkspace) {
    let source = pending(storage).remove(0);
    assert!(
        storage
            .store_note_embeddings(MODEL, &source, &[chunk(vec![1.0, 0.0])])
            .expect("store")
    );
}

#[test]
fn an_indexed_note_is_found_and_leaves_the_queue() {
    let storage = workspace();
    index(&storage);
    assert!(pending(&storage).is_empty());
    let hits = storage
        .nearest_notes(MODEL, &[1.0, 0.0], 5)
        .expect("nearest");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].note_id, "note-1");
    let coverage = storage.semantic_coverage(MODEL).expect("coverage");
    assert_eq!((coverage.indexed, coverage.total), (1, 1));
}

#[test]
fn an_edit_or_rename_drops_the_vectors() {
    let storage = workspace();
    index(&storage);
    storage
        .apply_operations(&[save_document("note-1", 1, "# New words", 2)])
        .expect("save");
    assert_eq!(pending(&storage).len(), 1);
    index(&storage);
    storage
        .apply_operations(&[op(WorkspaceOperation::RenameNode {
            id: "note-1".into(),
            title: "Renamed".into(),
            at: 3,
        })])
        .expect("rename");
    assert_eq!(pending(&storage).len(), 1);
}

#[test]
fn a_result_for_text_that_changed_meanwhile_is_discarded() {
    let storage = workspace();
    let source = pending(&storage).remove(0);
    storage
        .apply_operations(&[save_document("note-1", 1, "# Changed", 2)])
        .expect("save");
    assert!(
        !storage
            .store_note_embeddings(MODEL, &source, &[chunk(vec![1.0, 0.0])])
            .expect("store")
    );
    assert!(
        storage
            .nearest_notes(MODEL, &[1.0, 0.0], 5)
            .expect("nearest")
            .is_empty()
    );
}

#[test]
fn trashed_notes_are_neither_queued_nor_returned() {
    let storage = workspace();
    index(&storage);
    storage
        .apply_operations(&[op(WorkspaceOperation::TrashSubtree {
            root_id: "note-1".into(),
            at: 4,
        })])
        .expect("trash");
    assert!(pending(&storage).is_empty());
    assert!(
        storage
            .nearest_notes(MODEL, &[1.0, 0.0], 5)
            .expect("nearest")
            .is_empty()
    );
}
