CREATE TABLE image_text (
    id INTEGER PRIMARY KEY,
    content_hash TEXT NOT NULL UNIQUE,
    text TEXT NOT NULL
) STRICT;

CREATE VIRTUAL TABLE image_text_fts USING fts5(
    text,
    content = 'image_text',
    content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO image_text_fts(image_text_fts, rank) VALUES ('secure-delete', 1);

CREATE TRIGGER image_text_index_insert AFTER INSERT ON image_text BEGIN
    INSERT INTO image_text_fts(rowid, text) VALUES (NEW.id, NEW.text);
END;

CREATE TRIGGER image_text_index_delete AFTER DELETE ON image_text BEGIN
    INSERT INTO image_text_fts(image_text_fts, rowid, text) VALUES ('delete', OLD.id, OLD.text);
END;

CREATE TRIGGER image_text_index_update AFTER UPDATE ON image_text BEGIN
    INSERT INTO image_text_fts(image_text_fts, rowid, text) VALUES ('delete', OLD.id, OLD.text);
    INSERT INTO image_text_fts(rowid, text) VALUES (NEW.id, NEW.text);
END;

CREATE TRIGGER image_text_scrub_locked_note AFTER UPDATE OF locked_at ON workspace_nodes
WHEN NEW.locked_at IS NOT NULL BEGIN
    DELETE FROM image_text
    WHERE content_hash IN (SELECT content_hash FROM note_images WHERE note_id = NEW.id);
END;

CREATE TRIGGER image_text_scrub_locked_attachment AFTER INSERT ON note_images
WHEN EXISTS (SELECT 1 FROM workspace_nodes WHERE id = NEW.note_id AND locked_at IS NOT NULL) BEGIN
    DELETE FROM image_text WHERE content_hash = NEW.content_hash;
END;

CREATE TRIGGER image_text_drop_detached AFTER DELETE ON note_images
WHEN NOT EXISTS (SELECT 1 FROM note_images WHERE content_hash = OLD.content_hash) BEGIN
    DELETE FROM image_text WHERE content_hash = OLD.content_hash;
END;
