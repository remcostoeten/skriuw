# ADR-0087: Block references are Obsidian block ids and read-only embeds

- Status: accepted
- Date: 2026-12-26

## Context

Users want to show a block of one note inside another. That needs a way to name
a block that survives editing, a Markdown spelling that survives export and
import, and a rule for what happens when the source changes, moves or is locked.

Blocks in the document have no identity of their own, apart from linked check
items. Giving every block an id would add an attribute that Markdown cannot
carry and that every split, join and paste would have to manage.

## Decision

### A block id is text

A block is named the way Obsidian names it: ` ^id` at the end of its line, or
`^id` on a line of its own after a block that has no line to end, such as a code
block, a table, a quote or a list.

The id is ordinary text in the document. It needs no schema attribute and no
migration, it moves with its block, and it round-trips through Markdown,
history, sync and archives without special handling. The editor shows it muted.
Note titles leave it out. An id must hold a letter, so `x ^2` stays text. Ids
that Skriuw creates are six characters and are added only when a block is first
referenced.

Editing or deleting the id breaks the references to it. A copy of a block in the
same note keeps the id, and the first one in the note wins.

Check items are never named on their own line, because that text is also a task
title. Copying a reference to one names the whole checklist.

### An embed is one block with a portable spelling

`![[Note title#^id]]` on a line of its own is a `block_embed` node. The same
text inside a sentence, on the first line of a list item or in a callout title
stays text. Other Markdown editors show the line, and Obsidian renders it.

The document also keeps the source note's id, when it is known, so a rename does
not break the embed. Markdown carries only the title, and export writes the
current one. After import the title is looked up again, without regard to case,
and a `folder/Title` path picks between notes with the same title. When several
notes share a title, the one holding the block id wins.

### Transclusion is read-only

The embed draws a copy of the stored block. It is edited in its source note,
which Enter or its title opens at the block. Editing in place would mean two
editors writing one document, with two undo histories and conflicting saves, for
little gain over opening the source.

The copy is not part of the host note: search, word counts, history, export,
public links and AI actions see the `![[...]]` line, not the other note's words.
Code is not highlighted in the copy, and drawings, database boards and media
show as one line of text.

### Cycles cannot happen

An embed inside an embedded block stays as its `![[...]]` text. Only one level
is ever drawn, so there is nothing to detect.

### Locked notes are never shown

A block of a note that is locked, or sits in a locked folder, is not shown even
while the session holds the key, as
[ADR-0044](0044-locked-notes.md) does for AI actions. A locked note would
otherwise appear inside an unlocked one. The embed says the note is locked and
keeps its title, which the lock does not hide.

### Resolution stays off the interaction paths

The embed subscribes to stored documents, so typing does not touch it. A
document is first read for an embed after the next paint, and later changes are
also applied after a paint, except a new lock, which hides the copy at once.
Answers are kept per stored document, so showing a note again draws its embeds
immediately.

In a note above the bounded window threshold
([ADR-0060](0060-progressive-bounded-editor-window.md)) only embeds inside the
rendered window exist, and they resolve as the window grows. The source is read
from the whole stored document, so a block anywhere in a long note can be
embedded, and opening the source moves the window to it.

## Consequences

- An embed shows the source as last saved, a moment behind typing in another
  pane.
- A build without this node cannot read the document JSON of a note that holds
  an embed. It shows the note as empty, and an edit there would overwrite it, so
  update other devices before opening such a note on them.
- Obsidian imports keep block embeds. Other note and heading embeds still become
  links.
- The native mobile editor shows the `![[...]]` line and does not draw the copy.
- Deferred: heading and whole-note embeds, `[[Note#^id]]` links that jump to a
  block, editing in place, and a picker that searches blocks.
