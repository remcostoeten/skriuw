import assert from "node:assert/strict";
import { test } from "vitest";
import { createMemoryBridge } from "@skriuw/renderer-core/bridge/memory-adapter";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import type { WorkspaceSnapshot } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { projectTaskRows } from "@skriuw/renderer-core/tasks/rows";
import {
  RECENT_LIMIT,
  homeHeading,
  nodeSummarySelector,
  selectHomeSections,
  tasksDueText,
  todayEntrySelector,
  untilNextDay,
  updatedLabel,
} from "@/features/home/home-model";
import { datasetSnapshot } from "@/shell/worst-case-workspace";
import { openWorkspaceSession } from "@/shell/workspace-session";

async function stateOf(snapshot: WorkspaceSnapshot): Promise<RendererState> {
  const session = await openWorkspaceSession(createMemoryBridge({ snapshot }), (error) => {
    throw error;
  });
  const state = session.store.getState();
  await session.close();
  return state;
}

test("recent holds the notes changed last, without pinned notes or journal entries", async () => {
  for (const dataset of ["demo", "huge"] as const) {
    const snapshot = datasetSnapshot(dataset);
    const changed = snapshot.nodes.map((node, index) => ({ ...node, updatedAt: 1000 + index }));
    const state = await stateOf({ ...snapshot, nodes: changed });
    const expected = changed
      .filter(
        (node) =>
          state.nodes.has(node.id) &&
          node.kind === "note" &&
          node.pinnedAt == null &&
          node.parentId !== JOURNAL_ROOT_ID,
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, RECENT_LIMIT)
      .map((node) => node.id);
    assert.ok(expected.length > 0);
    assert.deepEqual(selectHomeSections(state).recent, expected);
  }
});

test("folders lists the top level and leaves the journal to its own row", async () => {
  const state = await stateOf(datasetSnapshot("demo"));
  const { folders } = selectHomeSections(state);
  assert.ok(folders.length > 0);
  assert.ok(!folders.includes(JOURNAL_ROOT_ID));
  assert.ok(folders.every((id) => state.nodes.get(id)?.parentId === null));
});

test("a locked note shows no text, even while this session can read it", async () => {
  const snapshot = datasetSnapshot("demo");
  const open = await stateOf(snapshot);
  const id = open.noteIds.find(
    (noteId) => (nodeSummarySelector(noteId)(open)?.excerpt ?? "").length > 0,
  );
  assert.ok(id);
  const locked = await stateOf({
    ...snapshot,
    nodes: snapshot.nodes.map((node) => (node.id === id ? { ...node, lockedAt: 1 } : node)),
  });
  const summary = nodeSummarySelector(id)(locked);
  assert.equal(summary?.locked, true);
  assert.equal(summary?.excerpt, "");
});

test("an empty workspace has no sections and nothing due", async () => {
  const state = await stateOf(datasetSnapshot("empty"));
  assert.deepEqual(selectHomeSections(state), { pinned: [], recent: [], folders: [] });
  assert.deepEqual(todayEntrySelector(todayKey())(state), {
    excerpt: "",
    locked: false,
    mood: null,
  });
  assert.equal(tasksDueText(projectTaskRows(state), todayKey()), "Nothing due today");
});

test("the tasks line counts what is due and what is late, and skips the rest", async () => {
  const [row] = projectTaskRows(await stateOf(datasetSnapshot("demo")));
  assert.ok(row);
  const rows = [
    { ...row, done: false, dueDate: "2026-12-12" },
    { ...row, done: false, dueDate: "2026-12-10" },
    { ...row, done: false, dueDate: "2026-12-13" },
    { ...row, done: false, dueDate: null },
    { ...row, done: true, dueDate: "2026-12-12" },
  ];
  assert.equal(tasksDueText(rows, "2026-12-12"), "2 tasks due, 1 overdue");
  assert.equal(tasksDueText(rows.slice(0, 1), "2026-12-12"), "1 task due");
});

test("dates read as short as they can", () => {
  function at(day: number, year = 2026): number {
    return new Date(year, 11, day, 12).getTime();
  }
  assert.equal(homeHeading("2026-12-12"), "Saturday 12 December");
  assert.equal(updatedLabel(at(12), "2026-12-12"), "Today");
  assert.equal(updatedLabel(at(11), "2026-12-12"), "Yesterday");
  assert.equal(updatedLabel(at(1), "2026-12-12"), "1 Dec");
  assert.equal(updatedLabel(at(1, 2025), "2026-12-12"), "1 Dec 2025");
});

test("the next day starts at local midnight, across months and clock changes", () => {
  assert.equal(untilNextDay(new Date(2026, 11, 12, 23, 59)), 60_000);
  for (const now of [
    new Date(2026, 11, 31, 18),
    new Date(2026, 2, 29, 0),
    new Date(2026, 9, 25, 0),
  ]) {
    const next = new Date(now.getTime() + untilNextDay(now));
    assert.equal(next.getHours(), 0);
    assert.notEqual(next.getDate(), now.getDate());
  }
});
