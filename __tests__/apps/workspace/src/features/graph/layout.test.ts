import assert from "node:assert/strict";
import { test } from "vitest";
import { createForceLayout, graphBounds, type ForceLayout } from "@/features/graph/layout";

function finish(layout: ForceLayout): void {
  let running = true;
  while (running) running = layout.step();
}

test("the layout finishes, stays finite, and repeats itself", () => {
  const edges = [
    { source: 0, target: 1 },
    { source: 1, target: 2 },
  ];
  const first = createForceLayout(4, edges);
  const second = createForceLayout(4, edges);
  finish(first);
  finish(second);
  assert.deepEqual([...first.x], [...second.x]);
  assert.ok([...first.x, ...first.y].every((value) => Number.isFinite(value)));
  const bounds = graphBounds(first.x, first.y);
  assert.ok(bounds.width > 0 && bounds.height > 0);
});

test("an empty graph has nothing to lay out", () => {
  const layout = createForceLayout(0, []);
  assert.equal(layout.step(), false);
});
