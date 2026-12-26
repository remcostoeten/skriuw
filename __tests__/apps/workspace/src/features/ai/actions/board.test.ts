import assert from "node:assert/strict";
import { EditorState } from "prosemirror-state";
import { test } from "vitest";
import { resolveFolderPath } from "@skriuw/renderer-core/database/embed";
import {
  MAX_BOARD_CARDS,
  appendBoardTransaction,
  parseBoardPlan,
  planBoard,
  removeBoardTransaction,
} from "@/features/ai/actions/board";
import { parseProductMarkdown } from "@/features/editor/schema";
import { createHarness } from "../../agents/harness";

const REPLY = JSON.stringify({
  name: "Launch",
  lanes: ["To do", "Done"],
  cards: [
    { title: "Write copy", lane: "to do" },
    { title: "Ship", lane: "Done" },
  ],
});

function planOf(reply: string) {
  const parsed = parseBoardPlan(reply);
  assert.ok(parsed.ok);
  return parsed.plan;
}

function ids() {
  let next = 0;
  return () => `board-${(next += 1)}`;
}

test("a board reply is read, fenced or not, with lanes matched loosely", () => {
  assert.deepEqual(
    planOf(`\`\`\`json\n${REPLY}\n\`\`\``).cards.map((card) => [card.title, card.lane]),
    [
      ["Write copy", "To do"],
      ["Ship", "Done"],
    ],
  );
});

test("a malformed or oversized reply is refused whole", () => {
  const tooMany = JSON.stringify({
    name: "Big",
    lanes: ["To do"],
    cards: Array.from({ length: MAX_BOARD_CARDS + 1 }, (_, index) => ({
      title: `Card ${index}`,
      lane: "To do",
    })),
  });
  for (const reply of [
    "Here is your board.",
    "{}",
    JSON.stringify({ name: "A", lanes: ["x", "X"], cards: [{ title: "a", lane: "x" }] }),
    JSON.stringify({ name: "A", lanes: ["x"], cards: [{ title: "a", lane: "y" }] }),
    tooMany,
    "x".repeat(40_000),
  ]) {
    assert.equal(parseBoardPlan(reply).ok, false, reply.slice(0, 40));
  }
});

test("accepting creates a folder beside the note with only the kept cards", () => {
  const harness = createHarness([
    { id: "projects", kind: "folder", title: "Projects" },
    { id: "taken", kind: "folder", title: "Launch", parentId: "projects" },
    { id: "note", kind: "note", title: "Plan", parentId: "projects" },
  ]);
  const write = planBoard(
    harness.store.getState(),
    planOf(REPLY),
    new Set(["1"]),
    "note",
    5,
    ids(),
  );
  assert.equal(write.status, "ready");
  if (write.status !== "ready") return;
  harness.store.applyOperations(write.operations);
  const state = harness.store.getState();

  assert.equal(write.path, "Projects/Launch 2");
  assert.equal(resolveFolderPath(state, write.path), write.folderId);
  assert.equal(state.childrenByParent.get(write.folderId)?.length, 1);
});

test("nothing is planned when every card is left out", () => {
  const harness = createHarness([{ id: "note", kind: "note", title: "Plan" }]);
  const write = planBoard(
    harness.store.getState(),
    planOf(REPLY),
    new Set(["0", "1"]),
    "note",
    5,
    ids(),
  );
  assert.equal(write.status, "refused");
});

test("undo takes the block out again and the folder is trashed separately", () => {
  const before = EditorState.create({ doc: parseProductMarkdown("# Plan\n\nText\n") });
  const appended = before.apply(appendBoardTransaction(before, "Launch"));
  const removal = removeBoardTransaction(appended, "Launch");
  assert.ok(removal);
  const after = appended.apply(removal);

  assert.equal(removeBoardTransaction(after, "Launch"), null);
  assert.equal(after.doc.textContent, before.doc.textContent);
});
