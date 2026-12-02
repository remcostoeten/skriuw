import { expect, test } from "vitest";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import { journalMoodProperty } from "@skriuw/renderer-core/journal/operations";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { productSchema } from "@/features/editor/schema";
import {
  mergeDayOperations,
  mergeJournalDay,
  mergeRefusal,
  mergedDayDocument,
  undoDayMerge,
} from "@/features/journal/merge-day";
import { setupTauriInvokeStub } from "../../shared/tauri-stub";
import {
  DAY,
  daySnapshot,
  type DayNote,
} from "../../../../../packages/renderer-core/src/journal/day-fixture";

setupTauriInvokeStub();

const PAIR = { primaryId: "main", extraId: "extra" };

function paragraph(text: string, marks: readonly object[] = []) {
  return { type: "paragraph", content: [{ type: "text", text, marks }] };
}

function state(main: Partial<DayNote> = {}, extra: Partial<DayNote> = {}) {
  return createInitialState(
    daySnapshot([
      { id: "main", createdAt: 1, content: [paragraph("A")], ...main },
      { id: "extra", createdAt: 2, content: [paragraph("B"), paragraph("C")], ...extra },
    ]),
  );
}

function savedText(operations: readonly WorkspaceOperation[]): string[] {
  const save = operations.find((operation) => operation.type === "save_document");
  if (save?.type !== "save_document") return [];
  const blocks: string[] = [];
  productSchema.nodeFromJSON(save.documentJson).forEach((block) => blocks.push(block.textContent));
  return blocks;
}

test("the extra's blocks follow the main page and the extra goes to the trash", () => {
  const operations = mergeDayOperations(state(), PAIR, 7);
  expect(savedText(operations)).toEqual(["A", "B", "C"]);
  expect(operations.at(-1)).toEqual({ type: "trash_subtree", rootId: "extra", at: 7 });
});

test("only an empty trailing paragraph of the main page is dropped", () => {
  const empty = { type: "paragraph" };
  const main = { content: [paragraph("A"), empty, empty] };
  expect(savedText(mergeDayOperations(state(main), PAIR, 7))).toEqual(["A", "", "B", "C"]);
  expect(savedText(mergeDayOperations(state({ content: [empty] }), PAIR, 7))).toEqual(["B", "C"]);
});

test("a page with ink or a lock is refused", () => {
  expect(mergeRefusal(state({}, { drawing: "ink" }), PAIR)).toBe("ink");
  expect(mergeRefusal(state({}, { sealed: true }), PAIR)).toBe("locked");
  expect(mergeRefusal(state({ sealed: true }), PAIR)).toBe("locked");
  expect(mergeRefusal(state({ drawing: "ink" }), PAIR)).toBeNull();
});

test("the extra's tasks get new identities and its threads are removed", () => {
  const marks = [{ type: "annotation", attrs: { threadId: "thread" } }];
  const list = {
    type: "check_list",
    content: [
      {
        type: "check_item",
        attrs: { checked: false, taskId: "task", blockId: "block" },
        content: [paragraph("Call", marks)],
      },
    ],
  };
  const merged = mergedDayDocument(
    productSchema.nodeFromJSON({ type: "doc", content: [paragraph("A", marks)] }),
    productSchema.nodeFromJSON({ type: "doc", content: [list] }),
  );
  merged.check();
  const item = merged.child(1).child(0);
  expect(item.textContent).toBe("Call");
  expect(item.attrs.taskId).toEqual(expect.any(String));
  expect([item.attrs.taskId, item.attrs.blockId]).not.toContain("task");
  expect(item.attrs.blockId).not.toBe("block");
  expect(JSON.stringify(merged.child(0).toJSON())).toContain("thread");
  expect(JSON.stringify(merged.child(1).toJSON())).not.toContain("thread");
});

test("the mood comes along only when the main page has none", () => {
  const store = createRendererStore(state());
  store.applyOperations([
    { type: "set_note_property", property: journalMoodProperty("extra", "low", 1), at: 2 },
  ]);
  function types() {
    return mergeDayOperations(store.getState(), PAIR, 7).map(({ type }) => type);
  }
  expect(types()).toContain("set_note_property");
  store.applyOperations([
    { type: "set_note_property", property: journalMoodProperty("main", "good", 1), at: 3 },
  ]);
  expect(types()).not.toContain("set_note_property");
});

test("undo restores both pages, and refuses once the day changed", async () => {
  const store = createRendererStore(state());
  const first = await mergeJournalDay(store, DAY, "extra");
  if (!first.ok) throw new Error(first.refusal);
  expect(store.getState().nodes.has("extra")).toBe(false);
  expect(await undoDayMerge(store, first.merge)).toBe(true);
  expect(store.getState().nodes.has("extra")).toBe(true);
  expect(store.getState().documents.get("main")?.documentJson).toEqual(
    first.merge.before.documentJson,
  );
  const second = await mergeJournalDay(store, DAY, "extra");
  if (!second.ok) throw new Error(second.refusal);
  expect(await undoDayMerge(store, { ...second.merge, revision: 0 })).toBe(false);
});

test("a page that is no longer an extra is refused", async () => {
  const store = createRendererStore(state());
  expect(await mergeJournalDay(store, DAY, "main")).toEqual({ ok: false, refusal: "changed" });
});
