# Note links

## Authoring contract

The rich editor has one note-link trigger: `@`. Typing it at a text boundary opens note suggestions. The query may contain spaces so the same menu can select an existing note or create and link a new multi-word title. Enter or Tab accepts the highlighted item; Escape leaves the typed text unchanged.

Tags use `#` and people use `$`. `[[` does not open completion in the rich editor.

Every accepted note link is the existing `mention_ref` node with `kind: "note"` and a stable target ID. Renaming a target refreshes its visible label without changing the relationship. There is no second node type, suggestion index, resolver, or persistence path.

## Markdown boundary

Structured note links serialize as `[[current title]]` in raw Markdown and portable exports. Markdown paste, raw-mode parsing, archive restore, and provider import continue to recognize that bracketed representation so existing workspaces and Obsidian-style files remain compatible.

Bracketed syntax is therefore an interchange representation, not a second rich-editor authoring method. An unresolved or ambiguous imported wiki-link remains literal source text, and standard Markdown links containing brackets must not become note references.

## Day and event mentions

`mention_ref` has two more kinds. A `day` has a date key as its id and is
written `[[2026-11-30]]`. An `event` has an event id, or an event id and one
occurrence, and is written `[Title](skriuw://event/<id>)` with `?on=` for the
occurrence. `[[2026-02-30]]` is not a date and stays a note link, and an event
link with another mark stays a link.

Neither kind is a reference: they enter no reference projection and need no
target. A day opens its journal day. An event opens nothing yet. In the
standalone editor both are inert. A kind this build does not know shows its
label. Public links carry the label text only
([ADR-0068](../adr/0068-day-and-event-mentions.md)).

An imported `[[2026-11-30]]` becomes a note mention when exactly one imported
file outside the journal has that title.

## Relationship panel

The inspector exposes stable relationships only:

- `Backlinks` lists notes that link to the active note.
- `Links to` lists notes targeted by the active note.
- `Tags & people` lists the active note's other structured references.

Plain occurrences of another note's title stay ordinary prose. They are never stored or projected as a relationship. The Relationship Explorer can list them as unlinked mentions, a suggestion surface that turns an occurrence into a regular `mention_ref` only when the user asks.

## Unlinked mentions

- The term is the note's title with whitespace collapsed. Titles under three characters, titles without a letter, generic titles such as “Untitled”, and journal entries produce no term. Notes have no aliases.
- A match is case-insensitive and whole-word; any whitespace run in the text matches a space in the title. Matches inside code blocks, raw Markdown, `code` or `link` marks, bare URLs, and existing note links are skipped, as is the note's own body.
- Candidates come from the full-text index (`search_workspace`, at most 100 notes) once the section has been visible for 250 ms, and are verified against the in-memory documents. Trashed and locked notes are skipped. At most five mentions per note and fifty in total are listed.
- Linking re-verifies each mention against the current stored document and saves every changed note with `save_document`, so the link goes through the ordinary operation path by note ID. “Link all” is one commit. The confirmation toast offers Undo, which restores each linked note's previous body unless that note was edited afterwards.
- Enter opens the source note with the mention selected. `L` on a focused row links it.
