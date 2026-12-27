# ADR-0102: Screens and settings load after the first render

- Status: accepted
- Date: 2026-12-27

## Context

Every screen was imported statically, so the files the shell cannot start
without held the calendar, the settings dialog, version history, tasks, media
and the rest, although the first render draws one screen and no dialog. The
recorded startup size had reached 1150 KB gzip in 56 files
([`apps/workspace/startup-budget.json`](../../apps/workspace/startup-budget.json)).

The [performance contract](../performance-contract.md) forbids loading a screen's
code on demand after startup. [ADR-0061](0061-early-workspace-read-and-deferred-raw-editor.md)
made one exception for the raw Markdown editor: loaded before the first render
when the first screen needs it, and right after the first commit otherwise.

## Decision

The same rule now covers the calendar and its sidebar, version history, tasks,
the database view, the media library, the trash, the tags and people views, the
settings dialog and the on-screen keyboard. `app/deferred-component.tsx` wraps
each one: it renders synchronously once loaded, renders nothing before that, and
never suspends, so loading does not remount anything or show a fallback.

Startup awaits `preloadRouteSurfaces` before the first render, so a workspace
opened on one of these screens draws it in the first commit.
`warmDeferredSurfaces` starts every other load right after that commit. The
desktop agent bridge, which draws nothing, is imported when startup binds it.

The bundler puts everything an entry imports statically in one `shell` chunk,
beside the React chunk. Splitting screens off would otherwise turn the modules
they share with the shell into dozens of small startup files.

## Consequences

- Navigating to one of these screens between the first commit and the end of its
  load shows an empty area until the load finishes. Nothing is loaded on demand.
- A chunk that fails to load leaves its screen empty, is logged and shows a
  message with a reload action. The next visit tries again, although a browser
  may keep the failed result until reload.
- In the browser these chunks are precached best effort, not as files the
  install requires. A dropped request there leaves that screen unavailable
  offline until it loads once online.
- Startup fell to 974 KB gzip in 4 files.
