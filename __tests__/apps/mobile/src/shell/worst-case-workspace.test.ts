import assert from "node:assert/strict";
import { test } from "vitest";
import { createMemoryBridge } from "@skriuw/renderer-core/bridge/memory-adapter";
import { selectTrashEntries } from "@/features/trash/trash-model";
import { DATASETS, datasetFromSearch } from "@/shell/dataset";
import { fitsTitleLimit } from "@/shell/format";
import { datasetSnapshot } from "@/shell/worst-case-workspace";
import { openWorkspaceSession } from "@/shell/workspace-session";

test("every preview dataset opens and stays inside the core's title limit", async () => {
  for (const { id } of DATASETS) {
    const snapshot = datasetSnapshot(id);
    for (const node of snapshot.nodes) {
      assert.ok(node.title.trim().length > 0 && fitsTitleLimit(node.title), node.id);
    }
    const session = await openWorkspaceSession(createMemoryBridge({ snapshot }), (error) => {
      throw error;
    });
    await session.close();
  }
});

test("trash counts nested items once, across a thousand deleted notes", async () => {
  const session = await openWorkspaceSession(
    createMemoryBridge({ snapshot: datasetSnapshot("huge") }),
    (error) => {
      throw error;
    },
  );
  const entries = selectTrashEntries(session.store.getState());
  assert.equal(entries.length, 1284);
  assert.ok(entries.every((entry) => entry.descendantCount === 0));
  await session.close();
});

test("the address picks the dataset, then the tab's last choice, then the demo data", () => {
  assert.equal(datasetFromSearch("?data=worst", "one"), "worst");
  assert.equal(datasetFromSearch("", "one"), "one");
  assert.equal(datasetFromSearch("?data=unknown", null), "demo");
});
