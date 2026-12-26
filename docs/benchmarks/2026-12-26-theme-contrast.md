# Theme contrast and forced colors, 2026-12-26

A calculation from `packages/theme/tokens.ts` and a code pass over the desktop renderer. Nothing here was looked at on screen or with a forced-colors operating system setting.

## Method

For each theme, the WCAG contrast ratio of eight text colours (`foreground`, `muted-foreground`, `theme-text-secondary`, `theme-text-dim`, `destructive`, `editor-link`, `editor-note-link`, `reference-tag`) against ten surfaces (`background`, `card`, `popover`, `theme-bg-sidebar`, `theme-bg-editor`, `sidebar-background`, `muted`, `accent`, `theme-bg-hover`, `theme-bg-active`). Not every pair occurs in the interface, so a worst value on a hover surface is an upper bound on the problem. Opacity modifiers such as `text-muted-foreground/60` are not included and lower contrast further.

## Results

"Page" is the ratio on `background`. "Worst" is the lowest of the ten surfaces.

| Theme | Text colours below 4.5:1 on the page | Lowest ratio on any surface |
| --- | --- | --- |
| High contrast | none | 4.89 |
| Skriuw | dim text 3.27 | 2.37 |
| Paper | dim text 3.51, note links 3.93 | 2.87 |
| Embers | dim text 3.39 | 2.20 |
| Mocha | dim text 3.52 | 1.84 |
| Dusk | dim text 3.83 | 2.48 |
| Dawn | muted and secondary 3.40, dim 2.52, note links 2.56 | 1.91 |
| Latte | muted and secondary 4.20, dim 3.39, links 4.35, note links 2.92 | 1.83 |
| Gruvbox dark | dim 3.46, red 4.20, links 4.18 | 2.44 |
| Gruvbox light | dim 4.25, note links 4.40 | 2.79 |
| Tokyo Night | dim 3.37 | 1.97 |
| Tokyo Night Day | dim 2.79, red 4.16, links 4.30, note links 4.00, tags 4.23 | 1.91 |

The existing palettes are unchanged. Raising their dim and link colours would change how each theme looks, which is a design decision. High contrast is the theme that meets 4.5:1 everywhere, and `__tests__/packages/theme/tokens.test.ts` holds it there.

## Forced colors

Forced colors replaces theme colours with the system palette, so one pass covers every theme. `apps/workspace/src/forced-colors.css` adds:

- a system-colour focus outline, including on controls that only tint on focus;
- an outline on selected, pressed, checked and current controls that otherwise differ only by fill;
- underline and line-through on changed words in diffs;
- an opt-out for colour samples: project, mood, highlight, ink, tag and theme swatches.

Checkboxes, radio buttons and settings toggles fall back to the native control.

## Still to check on a real system

- Windows contrast themes in the desktop app, in each of tree, tabs, palette, tasks, journal, calendar, settings and dialogs.
- Diagrams, drawings and Mermaid previews, which carry their own colours.
