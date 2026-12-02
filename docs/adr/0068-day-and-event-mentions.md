# ADR-0068: Day and event mentions are kinds of the existing node

- Status: accepted
- Date: 2026-12-01

## Context

Notes will mention calendar days and events. Documents sync between devices
that run different releases. An editor that meets a node type its schema does
not name opens the note empty and can save that over the content, and it drops
attributes it does not name.

## Decision

A day and an event are new values of `kind` on `mention_ref`, with the
attributes it already has. The occurrence of an event is part of the id. The
label never stores a time. Markdown is `[[2026-11-30]]` for a day and
`[Title](skriuw://event/<id>)` for an event, with `?on=` for one occurrence.

The reader ships one release before anything offers to write these mentions.
They are not references: `document_references` does not list them, so a target
that does not exist never refuses a save, an import or an archive.

## Consequences

- An older editor keeps the node and shows its label.
- Raw Markdown saved by an older editor turns an event into a bracketed label.
- Typing or pasting `[[2026-11-30]]` in this release creates a day mention. A
  note titled with a date becomes a day mention when a note that mentions it is
  edited as raw Markdown.
- Backlinks for days and events need a projection of their own.
