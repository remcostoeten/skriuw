import assert from "node:assert/strict";
import { EditorState } from "prosemirror-state";
import { test } from "vitest";
import {
  appendLinkPlanTransaction,
  linkCandidates,
  parseLinkPlan,
} from "@/features/ai/actions/links";
import { parseProductMarkdown, serializeProductMarkdown } from "@/features/editor/schema";
import { createHarness } from "../../agents/harness";

function workspace() {
  return createHarness([
    { id: "plan", kind: "note", title: "Plan" },
    { id: "launch", kind: "note", title: "Launch checklist" },
    { id: "secret", kind: "note", title: "Secret plan", lockedAt: 1 },
    { id: "linked", kind: "note", title: "Budget" },
    { id: "gone", kind: "note", title: "Old launch", deletedAt: 1 },
  ]).store.getState();
}

const NOTE = "# Plan\n\nPrepare the launch. See [[Budget]].\n";

test("locked, trashed, linked and the current note are never offered", () => {
  assert.deepEqual(
    linkCandidates(workspace(), "plan", NOTE).map((note) => note.noteId),
    ["launch"],
  );
});

test("only offered titles become links, and they read back as note links", () => {
  const candidates = linkCandidates(workspace(), "plan", NOTE);
  const plan = parseLinkPlan("- [[launch checklist]]\n- Invented note\n", candidates);
  assert.ok(plan.ok);
  const before = EditorState.create({ doc: parseProductMarkdown(NOTE) });
  const after = before.apply(appendLinkPlanTransaction(before, plan.links));
  assert.match(serializeProductMarkdown(after.doc), /\[\[Launch checklist\]\]/);
});

test("a reply naming no offered note is refused", () => {
  assert.equal(parseLinkPlan("Nothing fits.", []).ok, false);
});
