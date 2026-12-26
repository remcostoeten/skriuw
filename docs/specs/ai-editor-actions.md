# AI editor actions

The implementation contract for the selection and whole-note AI actions that put
model output next to canonical documents. It sits under ADR-0033 and reconciles
the v1-parity AI actions plan against the code that actually shipped in the AI
platform milestone.

## Scope

Selection actions live in the note editor's bubble menu and in the command
palette. Whole-note actions live in the palette only. Every action is a run
through the one provider seam; none of them is a second completion path.

## Actions are data

`apps/workspace/src/features/ai/actions/catalog.ts` holds the catalogue. An action names a
built-in prompt id and never carries prompt text, so the shipped wording lives
in `skriuw_domain::prompt::BUILT_IN_PROMPTS` and reaches the renderer through
the generated `contracts/generated/built-in-prompts.json`. A user-customised
copy of a built-in shadows it through `promptLibraryEntries`, so editing
"Rewrite" in settings changes what the bubble menu sends.

| Action | Prompt | Scope | Outcome |
| --- | --- | --- | --- |
| Rewrite | `rewrite` | selection | text |
| Improve writing | `improve` | selection | text |
| Fix spelling and grammar | `fix-grammar` | selection | text |
| Make shorter | `shorten` | selection | text |
| Make longer | `lengthen` | selection | text |
| Simplify | `simplify` | selection | text |
| Change tone | `change-tone` | selection | text |
| Translate | `translate` | selection | text |
| Diagram | `diagram` | selection | diagram |
| Custom instruction | `custom` | selection | text |
| Continue writing | `continue` | caret | text |
| Summarize note | `summarize` | note | text |
| Outline note | `outline` | note | text |
| Suggest a title | `title` | note | title |
| Extract tasks | `extract-tasks` | note | tasks |
| Suggest tags | `suggest-tags` | note | tags |
| Suggest links | `suggest-links` | note | links |
| Create database board | `board` | note | board |
| Create calendar event | `calendar-event` | selection | event |

`extract-tasks` and `suggest-tags` were added to the shipped library for this
feature, taking `BUILT_IN_PROMPT_LIBRARY_VERSION` to 2. Both ask for one item
per line so their output can be read as a plan rather than parsed as prose.

Scope decides the payload. `selection` sends the highlighted text, `caret` sends
the note up to the cursor — continuing writing must not be handed the text it is
supposed to be writing towards — and `note` sends the note's Markdown.

## The opt-in gate

Nothing here exists while AI is off. The palette commands come from
`aiEditorActionCommands`, which returns the shared empty array through
`guardAiRegistrations`. The bubble menu's AI button is absent because
`onAskAi` is null. The host that owns every AI surface mounts inside
`AiOptInGate` and is behind a lazy import, so with AI off no picker, preview
buffer, model lookup, or completion module is loaded at all.

A palette request made while the host chunk is still arriving is queued and
replayed once. Turning AI off drops the queue, so an opt-out followed by an
opt-in cannot replay a stale action.

With a split open both panes register a listener, and the request goes to the
pane holding the caret. When focus sits outside both — in the palette, say — the
most recently mounted pane answers.

Nothing in this path runs on startup, typing, save, navigation, or palette
open. `remote_ai_providers` is never read here: whether a provider is remote is
decided from its id, so no surface prompts the OS keyring.

## Disclosure before anything leaves the device

The compose step shows the resolved model and the exact user prompt that will be
sent, character for character — `aiActionUserPrompt` is the same function the
request builder uses, so the preview cannot drift from the payload. A non-local
provider is named together with the fact that the text leaves the device.

Consent itself is enforced at the seam (ADR-0033): a remote request without
current consent terminates as a typed provider error, which the surface reports
with its recovery action. The renderer does not keep a second consent model.

## Bounds

| Bound | Value | Source |
| --- | --- | --- |
| Input bytes | 128 KiB | `MAX_AI_ACTION_INPUT_BYTES` |
| Instruction bytes | 500 | `MAX_AI_ACTION_INSTRUCTION_BYTES` |
| Output bytes | the prompt's own `maxOutputBytes` | built-in prompt library |
| Duration | 60 s | `AI_ACTION_TIMEOUT_MS` |
| Retries | 0 | `AI_ACTION_RETRY_COUNT` |
| Plan items | 50 | `MAX_PLAN_ITEMS` |
| Task title bytes | 500 | `MAX_TASK_TITLE_BYTES` |
| Tag name bytes | 64 | `MAX_TAG_NAME_BYTES` |

Nothing is trimmed to fit. An oversized selection is refused with its measured
size and the limit, because half a selection produces output that looks complete
and is not. An over-long plan is refused for the same reason. Bounds are counted
in bytes, matching what the seam enforces.

## Preview buffer, one transaction, byte-for-byte cancel

Deltas accumulate in `AiActionRun.preview` and are painted from a single
animation frame. The canonical document is never a stream target, so cancelling,
timing out, failing, or discarding leaves the note exactly as it was — there is
nothing to roll back because nothing was written.

Accepting is one editor transaction, so one undo restores the note:

- **Replace** — `replaceRangeTransaction` over the captured range.
- **Insert below** — `insertBelowTransaction` after the block holding the range's
  end.
- **Rename note** (title) — the ordinary `rename_node` operation.

A result may also be copied, retried, or discarded. Retrying always fires a new
request id; ADR-0033 forbids retrying a stream that already produced output, and
that rule lives at the seam.

## Diagram results

`diagram` asks for exactly one fenced `mermaid` block drawn from the selection;
the optional instruction names a family or a focus. The result joins the text it
was drawn from: the range is not struck through, the only apply is **Insert
diagram** (`insertBelowTransaction`), and what is inserted is the fence alone
even when the model wrapped it in a sentence. The fence then routes like any
typed one ([embedded diagrams](embedded-diagrams.md#rendered-mermaid-fences)),
so a plain flowchart becomes the editable diagram block and the other families
become a code block with a rendered preview.

A finished reply is checked before it is offered: it must contain a closed
`mermaid` fence, and that fence must render through `renderMermaidSvg`. A reply
that fails is held back and followed by one repair request carrying the failed
reply and the renderer's message (`diagram-repair.ts`, through the session's
`repair` option). The repair is a new request under a new id, fired after a
`done` terminal, with the first reply discarded — the same footing as the
writer pressing Retry, not the seam-level retry ADR-0033 forbids, and
`retryCount` stays zero. It is spent once per run the writer started; a second
failure is offered as it came, because a block whose preview names its parse
error is more useful than no block. Stop during the check ends the run.

Once a run settles, the card draws every renderable `mermaid` fence in the
result (`diagramResultParts`, `ai-run-result-body.tsx`) with the same renderer
and theme palette as the editor, for any action, so the writer judges the
drawing rather than its source. A result holding a fence is shown whole instead
of as a word diff. A fence that fails to render shows its source and the
renderer's message; streaming text is never drawn, only the settled reply.

Markdown in a result becomes real blocks through the same
`markdownPasteSlice` the editor uses for pasted Markdown; anything that is not
Markdown is inserted as literal paragraphs.

## Reviewable plans

`extract-tasks` and `suggest-tags` never apply themselves. Their output is
parsed into a plan of deduplicated, individually tickable items. Output that is
not a list is refused rather than guessed at, so a confirmed plan cannot contain
a sentence of commentary posing as a task.

On confirmation the plan is applied through the ordinary domain operations:

- Tasks append a `check_list` of `check_item` nodes carrying fresh task and block
  identities from `taskCheckItemAttrs`, after which the note's normal promotion
  path owns them. An extracted task is the same object as a hand-typed one.
- Tags reuse an existing tag by name when there is one and otherwise submit a
  `create_tag` reference operation, then append ordinary `tag_ref` chips.

## Database boards

`board` asks for one JSON object naming the board, its lanes and its cards
(`actions/board.ts`). It reads the note, and an optional brief is enough on its
own, so it also works on an empty note. A reply that is not that shape, names a
lane it did not declare, or exceeds 8 lanes, 50 cards or 32 KiB is refused
whole. The card shows the name, lanes and cards, and single cards can be left
out. Discarding writes nothing.

Accepting commits one batch through `planDatabase`, the planner the MCP tool
`create_database` also uses: a folder beside the note (at the root when the
note's folder cannot be written as a path, such as in the journal), its board
layout grouped by a `Status` select column, and one note per kept card. A
`database_view` block ([ADR-0058](../adr/0058-database-board-blocks.md)) is then
added at the end of the note. The folder's title gets a number when a sibling
already has that name, so the block's path leads to the new folder.

Undo has two levels:

- Editor undo takes back the block only. The folder and its notes stay, as they
  would for a block inserted from the `/` menu.
- **Undo** on the confirmation toast moves the board folder and its notes to the
  trash, and removes the block when the note is still open. Otherwise the block
  stays and reports that its folder is gone.

## Calendar events

`calendar-event` turns the selection into a title, date words, times and an
optional calendar name (`actions/event.ts`). The model never works out a date:
its date words are resolved on the device with the same grammar as task due
dates, against the device's today and time zone. The card shows the proposal,
and **Review event** opens the calendar's event panel filled in. Nothing is
written, to a local or a connected calendar, until the writer saves there. When
the text has no usable date the panel opens with the date empty and refuses to
save until one is picked. A calendar is chosen by name only when the text names
one; calendar names are not sent to the model. The action is hidden while the
calendar is turned off.

## Link suggestions

`suggest-links` sends the note followed by the titles of notes it could link to
(`actions/links.ts`): live notes outside the journal that are not locked and not
linked yet, at most 200 titles and 12 KiB, those sharing words with the note
first. The compose step shows the titles as part of the exact request. A reply
line that is not one of the offered titles is dropped, so a link cannot point at
an invented note. The kept links are appended as ordinary note mentions in one
transaction.

Titles and tags already have their own actions, `title` and `suggest-tags`.

## Late results and stale ranges

Every run captures its note id, document range, and input text before anything
is sent. Applying re-reads that range from the live editor and refuses when the
note changed, the writer navigated away, or the range no longer fits the
document — `applyRefusal` returns the reason, so a stale result explains itself
instead of silently doing nothing or overwriting the wrong text.

The renderer-side consumer keys on request id and rejects out-of-order
sequences, and the run reducer ignores deltas and terminals belonging to a
superseded request. A deliberately late fake-provider result therefore cannot
reach a live buffer.

## Accessibility

- Every surface is a shared `Dialog`, so focus trapping, Escape, and top-layer
  stacking come from the platform. Content that acts on the page as it closes
  goes through `useDialogClose`, since everything outside an open modal is inert.
- The picker is a combobox over a listbox using `useListboxNavigation`, which
  provides `shift+arrow` as the jump-to-end alias for the 60% keyboards this is
  built for. The bubble menu's roving toolbar focus gained the same alias.
- Streaming progress is announced through one `role="status" aria-live="polite"`
  line per surface, naming the action and its state; refusals and provider
  errors are `role="alert"`.
- Every control is a real button reachable by plain Tab. The bubble menu's AI
  button is icon-only and carries both `title` and `aria-label`.
- Applying returns focus to the editor.

## Run recording

Each action passes its own origin — `editor:<action id>` — to
`startAiCompletion`, so run history distinguishes a rewrite from a translation
without inspecting prompts. Recording itself happens at the seam; see
`docs/specs/ai-run-history.md`.

## Verification

`__tests__/apps/workspace/src/features/ai/` covers the catalogue and its prompt references,
input and instruction bounds, plan parsing, the palette command gate and request
queue, the ProseMirror transactions, and — driven through the shipped completion
consumer — streaming, cancellation, timeout, malformed output, malformed plans,
superseded requests, and late results after navigation.
