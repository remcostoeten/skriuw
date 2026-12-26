-- The semantic search projection (ADR-0092). Derived and local: it is never
-- synced or exported, and it can be emptied and rebuilt at any time.
CREATE TABLE note_embeddings (
    note_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    chunk INTEGER NOT NULL CHECK (chunk >= 0),
    snippet TEXT NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (note_id, model, chunk)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER note_embeddings_on_document_insert AFTER INSERT ON documents
BEGIN
    DELETE FROM note_embeddings WHERE note_id = NEW.note_id;
END;

CREATE TRIGGER note_embeddings_on_document_change
AFTER UPDATE OF markdown, sealed_body ON documents
WHEN OLD.markdown IS NOT NEW.markdown OR OLD.sealed_body IS NOT NEW.sealed_body
BEGIN
    DELETE FROM note_embeddings WHERE note_id = NEW.note_id;
END;

CREATE TRIGGER note_embeddings_on_title_change
AFTER UPDATE OF title ON workspace_nodes
WHEN OLD.title IS NOT NEW.title
BEGIN
    DELETE FROM note_embeddings WHERE note_id = NEW.id;
END;
