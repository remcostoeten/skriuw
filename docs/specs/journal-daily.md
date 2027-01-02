# Journal daily entry

What a journal day offers beyond the editor: starting from a template,
recalling earlier entries that share the day, and stepping days by touch.
Keyboard navigation and the date grammar are in
[journal navigation](journal-navigation.md).

| File | Role |
| --- | --- |
| `apps/workspace/src/features/journal/templates/fill-entry.ts` | Template list, the remembered choice, and the plan that fills an entry. |
| `apps/workspace/src/features/journal/templates/starter.tsx` | The empty-entry affordance. |
| `packages/renderer-core/src/journal/on-this-day.ts` | Which earlier entries a day recalls, and their excerpts. Pure. |
| `apps/workspace/src/features/journal/navigation/day-swipe.ts` | The heading swipe recognizer. Pure. |
| `packages/renderer-core/src/journal/days.ts` | The notes of each day and which one is primary. |
| `packages/renderer-core/src/journal/entries.ts` | The entry projection every view reads, on desktop and phone. |
| `packages/renderer-core/src/journal/operations.ts` | The operations that create an entry and set its mood. |
| `apps/workspace/src/features/journal/day-state.ts` | Whether a day is unwritten, sealed or open. |
| `apps/workspace/src/features/journal/merge-day.ts` | Merging an extra page into its day, and the undo. |
| `packages/renderer-core/src/journal/word-goal.ts` | The daily word goal history, progress milestones, and goal stats. Pure. |
| `apps/workspace/src/features/journal/entry/word-goal-control.tsx` | The goal ring and menu. |
| `apps/workspace/src/features/journal/entry/entry-editor.tsx` | The entry's editor, its template starter and its focus rules. |
| `apps/workspace/src/features/journal/entry/controls.tsx` | The mood row and menu, the word goal and the entry actions. |
| `apps/workspace/src/features/journal/view-mode.ts` | The chosen view, remembered on the device. |
| `apps/workspace/src/features/journal/views/` | The Page, Stream and Month views and their pure day models. |
| `packages/renderer-core/src/journal/totals.ts` | Totals and the month grouping. Pure. |

## Views

The journal has three views of the same entries and no sidebar. The header
switches between them, `Shift+W` goes to the next one, and the palette has a command
for each. The choice is stored in `localStorage` as `skriuw.journal-view`; an
unknown value reads as Page.

With the calendar preview on, Page is the calendar's day view. Stream and Month
keep the `#/journal/<date>` route, choosing Page moves to `#/calendar/day/<date>`,
and `#/journal` without a date opens the calendar. `Shift+W` from any calendar
view opens Stream. Showing the calendar sets the stored view back to Page.

| View | Layout | Search | Totals, tags and mood trend |
| --- | --- | --- | --- |
| Page | One day: seven days, the entry, mood and word goal, then On this day | Look back, with a calendar and every entry by month | Look back |
| Stream | Every day newest first. Runs of days without an entry become one line | Filters in place, with a mood and a tag filter | Right column from 1100px; tags in the filter |
| Month | A month board or a year of months, with the day beside it | Dims the days that do not match; Enter opens the next older match | Year |

Every search field also reads the [date grammar](journal-navigation.md#grammar),
so `last friday` offers that day.

**Page.** The strip ends on today, and other windows are whole weeks away from
it, so picking a day never moves the strip. Look back hides the day instead of
unmounting it.

**Stream.** Days are drawn read only from their stored documents, 12 items at a
time, and more are added near either end of the scroller. One editor serves the
whole stream. It lives in a host element that moves into the open day, so
opening another day swaps its note and mounts nothing. A click places the caret
where the text was clicked. A locked entry shows no text.

**Month.** The current month ends with this week and is filled from the month
before up to five weeks. A goal day's dot is a dash. On a phone the cells show
dots, the day covers the board, and the board shows first.

## Focus

Opening a day leaves focus where it was, so `[`, `]`, `T` and the other plain
keys can be pressed repeatedly. Enter with nothing focused puts the caret in
the entry. Escape takes it out, except in Vim mode, while text is selected, or
while a menu is open. The "New journal entry" launch shortcut puts the caret in
today's entry. Notes still take focus when they open.

On a day without a note, Enter with nothing focused focuses the write surface.

## Unwritten, sealed and duplicate days

Opening a day never creates a note. An unwritten day shows a write surface
named "Write about" and the date. A press, the first character, Enter, a paste
or the start of a composition creates the note and puts the caret in it. The
first character lands in the entry. Tabbing past the surface creates nothing,
and shortcut letters typed on it are text. Choosing a mood or a template
creates the note too. In Stream, opening a day through search, Today or a link
creates nothing, while a press on an unwritten day does.

A sealed entry shows the unlock pane instead of the editor. Its starter and
word goal are hidden and its mood controls are disabled.

Two devices that were offline can each create a note for one day. The primary
is the note with the lowest creation time, then the lowest id compared as a
plain string, so every device shows the same one. Views, totals and word goals
read the primary. The other pages are listed under the entry as "Also written
on this day".

Merge adds the blocks of an extra after those of the primary and moves the
extra to the trash in one batch. Annotation marks of the extra are dropped, its
task lines get new identities, and its mood is kept only when the primary has
none. A locked page, a page with ink, and a page that changed twice during the
merge are refused in the row. Undo restores both pages while the primary is
still at the merged revision.

## Starting from a template

A day with no words shows a starter under the caret. It offers
every built-in note template except the blank one, followed by the personal
templates saved from notes.

- Picking a template fills the entry and stores its id in the workspace
  setting `journalTemplateId`. The next empty day offers that template as a
  single **Start from …** press, with **Change template** beside it.
- A template is applied only by that press. Opening or browsing a day never
  applies one, so an unvisited day stays empty and out of the calendar dots,
  lists, stats, and streak.
- Date stamps (`{{date}}` in personal templates, the built-in date headings)
  use noon of the entry's own day, not the moment of the press.
- The fill is one `save_document` at the entry's current revision plus a
  `rename_node` from the first heading. It runs after pending editor work is
  flushed, retries once on a revision conflict, and refuses an entry that has
  gained words in the meantime. The open editor adopts it as a remote write.
- Template properties are not applied. The entry's date and mood properties
  belong to the journal, and a personal template saved from another entry
  carries its own copies of them.
- A remembered personal template whose source note is gone falls back to the
  plain **Start from a template** state. A corrupt saved-template list leaves
  the built-in templates available; the template picker reports the corruption.

## On this day

A day lists earlier entries that share it, nearest first:

| Label | Day |
| --- | --- |
| A week ago | seven days back |
| A month ago | the same day of the previous month, only when that day exists there |
| A year ago, _n_ years ago | the same month and day in every earlier year |

Only entries with words or a mood count, the same rule the calendar uses, and
only days before the viewed one. February 29 recalls earlier leap days only.
Each row shows the label, the date, the mood, and an excerpt of at most 160
characters with the title heading, Markdown syntax, and untouched template
placeholders removed. Activating a row opens that day.

The list is a projection over renderer state. `selectJournalEntries` keeps
its last result while the maps it reads keep their identity, so every view
shares one pass and navigation does no I/O. In Stream and Month the rows carry
only the label, or the label and title.

## Mood trend

The mood trend shows the last 30 days as one bar per day, oldest on
the left. A rated day's bar rises with its mood in five steps from rough to
great and takes the mood's colour; a day with an entry but no mood is a short
grey bar; a day without an entry is a hairline, so gaps stay visible. Every bar is a button named by its date and mood that opens that day.

Below the strip, one line summarises the window: "Mostly good" names the level
nearest the mean score (great 2, good 1, neutral 0, low -1, rough -2), followed
by "trending up", "trending down", or "steady" when the second half
of the window differs from the first by at least half a step, or by less than
that, respectively. The comparison needs two rated days in each half; before
then the line carries only the lead. With no rated day it reads "No moods
logged yet". The year in Month lists the count of each mood.

The trend is a pure function over the projected entry list, so opening the
tab does no I/O.

## Word goal

`packages/renderer-core/src/journal/word-goal.ts` holds the goal history and
the goal statistics; `entry/word-goal-control.tsx` is the control each view shows.

The workspace setting `journalWordGoals` is a list of changes, each
`{ from: DateKey, words: number }`, where zero words turns the goal off. The
goal of a day is the latest change dated on or before it, so a change made
today applies from today on and every earlier day keeps the goal that applied
when it was written. A second change on the same day replaces the first, and
the list keeps at most 100 changes. Resetting preferences turns the goal off
from today without rewriting the history.

The history lives in settings rather than on each entry, so meeting a goal
writes nothing to the entry and typing never queues a property write.

- The control shows a 14px ring and "312 / 500" for a day that has a goal, and
  a dashed ring alone otherwise. Either opens a menu of Off, 250, 500, 750, and
  Custom, which turns the ring into a number field (Enter saves, Escape
  cancels). The menu always sets the goal from today.
- The count is the entry's saved word count from the store, the same number
  the footer shows. The goal adds no work to the keystroke path; it updates
  when the editor saves.
- A polite status region announces "Halfway to your 500 word goal." and
  "Word goal reached: 500 words." when a save crosses those points on the open
  day. Opening a day, switching days, or changing the goal primes the tracker
  without announcing.
- The totals add goal days and the goal streak once a goal has ever
  been set. The streak counts consecutive met days ending today, or yesterday
  while today is still short. The journal calendar draws a goal day's entry dot
  as a short dash and names it in the day's label.

## Stepping days by touch

Page carries **Previous day** and **Next day** buttons beside the strip and
Month carries them in the day, 44px under a coarse pointer. In Page, a
horizontal swipe of at least 64px across the strip or the date steps a day:
pulling right opens the previous day, pulling left the next. A drag that locks
to the vertical axis steps nowhere, and the editor itself takes no swipe so
text selection and scrolling are untouched.
