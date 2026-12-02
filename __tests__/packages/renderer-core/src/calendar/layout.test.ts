import assert from "node:assert/strict";
import { test } from "vitest";
import { formatClock, placeColumns } from "@skriuw/renderer-core/calendar/layout";

test("overlapping events share columns and separate ones do not", () => {
  const placed = placeColumns([
    { id: "a", startMinute: 540, endMinute: 600 },
    { id: "b", startMinute: 570, endMinute: 630 },
    { id: "c", startMinute: 700, endMinute: 760 },
  ]);
  const byId = new Map(placed.map((item) => [item.id, item]));
  assert.deepEqual([byId.get("a")!.column, byId.get("a")!.columns], [0, 2]);
  assert.deepEqual([byId.get("b")!.column, byId.get("b")!.columns], [1, 2]);
  assert.deepEqual([byId.get("c")!.column, byId.get("c")!.columns], [0, 1]);
  assert.equal(formatClock(545), "09:05");
});
