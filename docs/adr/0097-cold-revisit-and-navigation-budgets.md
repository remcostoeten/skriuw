# ADR-0097: Attribute the note-switch path before changing it

- Status: proposed
- Date: 2026-12-26

## Context

The cold editor revisit and navigation main-thread budgets of the
[performance contract](../performance-contract.md), both 8 ms, fail on every
fixture size. The
[2026-11-06 record](../benchmarks/2026-11-06-progressive-bounded-window.md)
measured a cold revisit of 7.6 to 9.7 ms on 50-block notes, which use no bounded
window, and keydown maxima between 5.7 and 15.3 ms. The cost left is the fixed
switch path, not the size of the document.

Reading that path, both a cached swap and a cold revisit pay for the React commit
of the selected-note consumers, `view.updateState` building the document and its
node views, scroll restoration and, by default, focus. A cold revisit adds only
`createCachedNote`: an `EditorState` with every plugin, the bounded document for
large notes, and pruning the working set. The document is already parsed, and
code tokens are cached per parsed node, so neither is repeated.

The cold figure is also a single sample per run, and identical runs have moved by
several milliseconds.

## Decision

Change no product code until the path is attributed. In order:

1. Give the harness enough cold revisits per run to report percentiles, and
   mark state creation, `updateState`, focus and the React commit separately.
2. Attribute one 50-block run, where no windowing is involved.
3. Change the largest cost, alone, with a before and after record on the 1,000
   and then the 5,000-note fixture.

The options the issue names, judged against what is known:

| Option | Judgement |
| --- | --- |
| Reuse warm editor state | Not the first move. State creation is the only part it saves, cached swaps already pay the rest, and the contract caps clean states at 32. |
| Smaller first window | Rejected. The first window is already sized to the viewport ([ADR-0060](0060-progressive-bounded-editor-window.md)), and notes without a window fail too. |
| Defer focus work | Only if attribution shows focus costs more than 1 ms. Keys pressed between the switch and the focus must still reach the editor, which needs its own check. |

Two further candidates to look at in the trace: the 4 ms first-highlight budget
for code blocks on a note's first visit, which is half the whole budget, and node
views that create observers and toolbars as they are built.

## Consequences

- Both budgets stay failing until that work is done. Neither is relaxed here.
- If the fixed path cannot meet 8 ms on the reference machine, changing the
  budget needs its own decision with the measurement behind it.
