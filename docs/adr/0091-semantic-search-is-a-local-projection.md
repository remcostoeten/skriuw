# ADR-0091: Semantic search is a local, opt-in projection built with Ollama

- Status: accepted
- Date: 2026-12-26
- Extends: [ADR-0041](0041-full-text-search-index.md),
  [ADR-0044](0044-locked-notes.md)

## Context

Full-text search finds the words a note uses. Searching by meaning needs
embeddings, which are derived from note text and can leak it: a stored vector
is partially invertible, and producing one means handing the text to a model.

## Decision

- **Off until asked.** A device setting, stored outside the workspace and never
  synced, turns it on. Nothing is embedded before that.
- **Local only.** Embeddings come from the Ollama runtime on this machine,
  which already refuses a non-loopback endpoint. Ollama's cloud models are
  refused by name, because they would send note text off the device. Skriuw
  does not start Ollama or download a model on its own.
- **A projection like the FTS index.** `note_embeddings` (migration 0037)
  holds one row per chunk and model. It is filled from the same projected text
  the full-text index holds, never from documents directly, and can be dropped
  and rebuilt at any time.
- **Invalidated by the database.** Triggers delete a note's rows when its text,
  title or seal changes, and a foreign key deletes them with the note. No
  writer has to remember to.
- **Locked notes are never embedded.** Sealed documents are excluded from the
  queue, locking removes existing rows in the same transaction through the
  trigger, and storing a result re-reads the text so a note locked or edited
  while the model ran is discarded.
- **Never synced, never exported.** The rows are not part of operations,
  checkpoints or portable archives. A local backup copies the database file
  and so includes them.
- **Off the editing path.** A background thread embeds a few notes at a time.
  Nothing waits for it on a save or on navigation. A query embeds the query
  text and ranks notes by their best chunk's cosine similarity, by scanning
  the stored vectors.
- **Desktop only.** The browser build has no local model runtime.

## Consequences

- Results lag an edit until the background pass reaches the note.
- A query reads every stored vector on the storage thread. That is acceptable
  for thousands of notes; a much larger workspace would need an index
  structure, which the projection can be rebuilt into without touching notes.
- Changing the model re-embeds the workspace.
