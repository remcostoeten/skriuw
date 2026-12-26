# ADR-0086: The first run ends in the user's own first note

- Status: accepted
- Date: 2026-12-26

## Context

A new visitor lands in the seeded preview workspace. Nothing leads from reading
it to writing.

## Decision

One non-modal card sits over the notes view of a seeded workspace. It offers a
new note, then waits for words in it. It is skipped with Escape or its button,
and it takes keyboard focus once so that works without a pointer.

The path is over when a note outside the preview has words, or when it is
skipped. Both are remembered as `firstRunDone` in workspace settings, which
survives a settings reset and travels with the workspace.

A workspace that was never seeded, or whose preview was adopted or reclaimed on
sign-in, never sees the card.

## Consequences

- Existing visitors of the preview who never wrote a note see the card once.
