# ADR-0077: Shortcuts fire under conditions, and sharing keys is classified

- Status: accepted
- Date: 2026-12-17

## Context

Every shortcut already had a condition in code: scopes gate it to routes or
surfaces such as the drawing overlay, and guards keep it silent while typing.
The settings ignored all of it. A combo counted as taken as soon as any action
used it, so `e` for Eraser blocked `e` for a notes-only action, while the page
showed nothing about where either one fires. Users could not narrow a
shortcut, remove one, or see which keys are shared.

## Decision

- **Conditions are data.** A window binding's effective condition is the set
  of routes it fires on plus whether it fires while typing. The default comes
  from the definition's scopes and `worksWhileTyping`. The user may narrow the
  routes and switch typing on or off; the choice is stored in the
  `shortcutConditions` setting and enforced on every keypress by the window
  binder. Plain keys never fire while typing, whatever the setting says.
- **Editor surfaces keep their own condition.** Bindings with `boundInEditor`
  live on a surface that decides when they are live. Bindings on a layered
  surface (`drawing`) stop the keypress after a match, so they may share keys
  with window bindings and win while the surface is active.
- **Sharing keys is classified, not forbidden.** Two bindings on the same keys
  are a `conflict` when both can fire on one keypress, `layered` when one sits
  on a layered surface, `separate` when their routes never overlap, and
  `prefix` when one chord starts the other's sequence. Only conflicts block a
  rebind; the user can still replace, swap or assign anyway. Quit always
  conflicts.
- **Any shortcut can be unbound.** A stored `null` removes the action's
  primary and alternate keys. Quit keeps its own switch.

## Consequences

- `findShortcutConflict` and the usage analysis live in
  `commands/shortcut-analysis.ts` and take the conditions; route reach is
  derived from `activeShortcutScopes`, so a new route scope is picked up
  without a separate table.
- A user can create a real conflict on purpose. Settings lists it under
  Conflicts until it is resolved.
