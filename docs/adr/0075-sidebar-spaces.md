# ADR-0075: A space is a folder with a synced marker

- Status: accepted
- Date: 2026-12-12
- Extends: [ADR-0065](0065-database-layouts-sync.md)

## Context

The sidebar shows every folder and note in one tree. Unrelated areas mix, and
one large folder pushes the rest out of view. Three prototypes were compared:
a space switcher above the tree, spaces in the navigation rail, and folders
with a separate notes column. The switcher was chosen. It leaves the rail
alone, works the same in the phone sheet, and costs 12 pixels of tree height.

A space needs a name, notes and an order, and it has to reach other devices. A
new operation kind would wait behind the gate of
[ADR-0070](0070-tolerant-sync-reader.md) until the Worker and every device can
read it.

## Decision

- **A space is an ordinary folder.** Nothing moves when a folder becomes a
  space or turns back into one, so links, trash, locks and exports are
  unaffected. A note belongs to its closest marked ancestor.
- **The marker travels in the folder's synced view.** `DatabaseView` has an
  optional `space` timestamp, written with the existing `set_database_view`
  operation. The domain treats a view's fields as a renderer concern, so
  storage, archives and the Worker do not change. Spaces are listed oldest
  marker first. Clearing the marker of a folder without a layout clears the
  whole entry.
- **The store narrows the tree.** `RendererState.treeView` holds the open
  space, whether the inbox is open and which long folders show in full.
  `visibleIds` is computed from it, so keyboard, selection, drag and the
  virtual list work on the rows that are on screen. A null tree view gives the
  plain tree, which the mobile app keeps.
- **Two rows stand for no node.** The inbox gathers a space's notes without a
  folder, and a "more" row ends a long folder. Their ids start with `@`, and
  they cannot be selected, moved, renamed or deleted.
- **The open space follows the open note.** When a note in another space
  becomes active, the sidebar moves to that space. Journal entries have no row
  and leave it alone.
- **The open space is a device preference** kept in local storage.

## Consequences

- Released builds already sync the marker and show the folder as before. If
  one of them changes the database layout of a folder that is a space, it
  writes the view without the marker and the folder stops being a space.
- The stored views keep at most 100 scopes, newest first. A workspace with
  more database layouts than that can lose the marker of its oldest space.
- Two devices that change the layout and the marker of one folder at the same
  time resolve as one change, the last to reach the server.
- A workspace without spaces keeps its tree order. Only the switcher row and
  the cap on long folders are new there.
