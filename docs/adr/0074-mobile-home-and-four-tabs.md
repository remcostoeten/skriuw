# ADR-0074: The mobile app opens on Home and keeps four tabs

- Status: accepted
- Date: 2026-12-12

## Context

The mobile app had the desktop rail as its tab bar: six destinations and the
account, seven labels of 10 points on a phone. The first tab showed the open
note, or an empty screen when there was none, so finding a note meant opening
the tree sheet first. A worst-case prototype compared three layouts, and the
one that starts on an overview was chosen, with a fixed tab bar added to it.

## Decision

- **The app opens on Home** (`/`), not on the last open note. Home shows
  today's journal entry and tasks, pinned items, the five notes changed last,
  the top-level folders, and the library: all notes, tags, people and trash.
- **The tab bar holds Home, Journal, Tasks and Search**, with New note between
  them. It stays on every screen. New note in a folder creates the note there.
- **Search is a tab** (`/search`) instead of a sheet. It still is not an
  `AppRoute`, because the desktop and browser builds reach it from the palette.
- **The open note has its own address** (`/note`) and carries the screen it was
  opened from. Its tab stays lit, and back returns to it with the folder, the
  journal day or the search query intact.
- **Screens below a tab claim the back press** on the overlay stack from
  ADR-0047: a note, a folder, tags, people and the trash go up one level. On a
  tab, back still leaves the application. They replace the history entry, as
  tabs do. A pull from the left edge does the same, and opens the tree on a tab.
- **The editor webview stays where it was**, mounted once beside the route slot
  and hidden unless a note is on screen (R-P2).
- **A locked note never shows its text on Home or in a folder**, also while the
  session holds the key.

## Consequences

- Tags, people and the trash take two taps instead of one.
- The tree sheet remains the place to rename, move, reorder and lock.
- `rememberLastNote` has no effect on the mobile app's first screen.
- The compact browser shell keeps its own tab bar (ADR-0080).
