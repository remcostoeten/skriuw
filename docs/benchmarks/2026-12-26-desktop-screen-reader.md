# Desktop screen reader pass, 2026-12-26

The [H1] audit of the desktop renderer ([#692](https://github.com/remcostoeten/skriuw/issues/692)).

**No screen reader was run**, neither NVDA, Orca nor VoiceOver. This is a source
review of what the renderer exposes: names, roles, focus order and live regions.
It cannot tell how anything is announced.

## Method

A scan of every `.tsx` file in `apps/workspace/src` for buttons without text or
label, form fields without a label, and click handlers on non-interactive
elements, followed by reading the tree, tabs, editor, pickers, calendar, tasks,
journal and settings components.

## Fixed in this pass

| Surface | Problem | Change |
| --- | --- | --- |
| Note editor | The editing area had no role or name. | `textbox`, multiline, named "Note body". |
| Command palette, AI menu, model and template pickers | The search field was named only by its placeholder. | A fixed accessible name. |
| AI menu, model and template pickers | Filtering changed the list silently. | The result count is a status message, as the palette already did. |
| Event panel | Both time fields were named "At". | "Start time" and "End time". |
| Sidebar | An unnamed `aside`; the tree did not say it allows several selections. | Named "Sidebar"; `aria-multiselectable`. |
| Editor tabs | The tab list also wrapped the split pane buttons. | The `tablist` role is on the row of tabs. |
| View switching | Moving between Notes, Journal, Tasks and the rest announced nothing. | The view name is a status message. |

## What the review found in order

- Toasts carry a live region from the notifier, and save failures use `alert`.
- Dialogs have a name, keep Tab inside and place focus on their first control.
- The rail, toolbar and tab close buttons have names; decorative markers are
  hidden from assistive technology.
- Tree rows expose level, position, set size, expansion and selection.
- Settings rows wrap their control in a label.

## Still needs a real screen reader

Run NVDA on Windows, Orca on Linux and VoiceOver on macOS, and record the result
here. Each finding becomes its own issue.

- **Editor.** Whether headings, lists, checklists and tables can still be read
  and navigated inside a named text box, and how node views (code, math,
  diagrams, database blocks, drawings) are announced.
- **Focus order** after opening and closing each dialog, sheet, menu and popover,
  and after deleting the focused row in the tree, tasks or trash.
- **Tree.** Announcements while expanding, dragging and renaming, and the virtual
  rows that stand for hidden items.
- **Calendar.** The month and week grids open and create with the pointer. The
  keyboard routes to the same actions need to be walked through.
- **Canvas surfaces.** Drawings, annotations, the relationship graph and the
  Excalidraw editor expose little structure by nature.
- **Editor tabs.** The overflow menu button still sits inside the tab list.
- **Announcement noise** from the new result counts while typing.
