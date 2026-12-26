# ADR-0088: Chat over a note or folder, with full-text retrieval

- Status: accepted
- Date: 2026-12-26

## Context

Writers want to ask questions about a note or about the notes in a folder. A
folder can hold far more text than a request should carry, so something has to
choose what is sent. The workspace already has a rebuildable FTS5 index
([ADR-0041](0041-full-text-search-index.md)). It has no embeddings, and adding
them would need a model, a new projection and its maintenance.

## Decision

**Retrieval uses the existing full-text index.** Embeddings stay a later option,
taken only if this proves too weak.

- **A note** is sent whole, or refused when it is over the 128 KiB input bound.
- **A folder** covers every live note under it. Up to 8 notes go without a
  search. Otherwise up to 8 words of the question, without common words, are
  each searched on their own, limited to the folder's notes, because the search
  command requires every term of one query to match. Notes that match more
  words come first, then by rank. With no match the 8 most recently changed
  notes are used. Each note contributes up to 4,000 characters around its first
  match.

**The surface is a panel beside the workspace**, opened from the palette with
**AI: Chat about this note** or **AI: Chat about this folder**. Its scope is
fixed when it opens. The panel says which model receives the text and whether it
leaves the device, lists the notes each answer used, and can show exactly what
was sent.

**Every question is one run** ([ADR-0040](0040-ai-runs-are-visible-work.md)): it
streams, can be stopped, is recorded in history as `chat:note` or
`chat:folder`, and warns at the provider's spending amount. A follow-up carries
up to the last four questions and answers in the prompt.

**Nothing is written to a note.** An answer can be copied
([ADR-0036](0036-ai-results-are-reviewed-in-place.md)).

**Locked notes** ([ADR-0044](0044-locked-notes.md)) are left out of the scope. A
note locked during a conversation also drops the turns that used it, both from
the panel and from what later questions send.

The conversation lives in memory and ends when the panel closes, AI is turned
off or the app restarts. The panel and its code load only while AI is on.

## Consequences

- No new index, migration or stored data.
- Word search misses synonyms and questions phrased unlike the notes, and
  matches only the start of a word. Questions about a whole large folder, such
  as a summary of everything in it, see only 8 notes.
- The answer names its sources but nothing verifies that it used only them.
