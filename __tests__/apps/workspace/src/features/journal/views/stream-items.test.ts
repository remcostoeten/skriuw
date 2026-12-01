import assert from "node:assert/strict";
import { test } from "vitest";
import type { JournalEntry } from "@skriuw/renderer-core/journal/entries";
import { STREAM_STEP, rangeShowing, streamItems } from "@/features/journal/views/stream-items";

function entry(dateKey: string): JournalEntry {
  return { noteId: `note-${dateKey}`, dateKey, title: "", mood: null, wordCount: 1, tagIds: [] };
}

test("days run newest first and a run of missing days becomes one gap", () => {
  const items = streamItems([entry("2026-12-01"), entry("2026-11-28")], [], true);
  assert.deepEqual(
    items.map(({ key }) => key),
    ["2026-12-01", "gap-2026-12-01", "2026-11-28"],
  );
  assert.deepEqual(items[1], {
    type: "gap",
    key: "gap-2026-12-01",
    days: ["2026-11-30", "2026-11-29"],
    total: 2,
  });
});

test("a long gap names seven days and counts them all", () => {
  const gap = streamItems([entry("2026-12-01"), entry("2026-10-01")], [], true)[1];
  assert.ok(gap?.type === "gap");
  assert.equal(gap.days.length, 7);
  assert.equal(gap.total, 60);
});

test("pinned days show without an entry and never replace one", () => {
  const items = streamItems([entry("2026-11-30")], ["2026-12-01", "2026-11-30"], true);
  assert.deepEqual(
    items.map((item) => (item.type === "day" ? item.entry?.noteId : null)),
    [undefined, "note-2026-11-30"],
  );
});

test("filtered streams have no gaps", () => {
  const items = streamItems([entry("2026-12-01"), entry("2026-10-01")], [], false);
  assert.equal(items.length, 2);
});

test("the range moves only for an item outside it", () => {
  const range = { from: 0, to: STREAM_STEP };
  assert.equal(rangeShowing(range, 3), range);
  assert.equal(rangeShowing(range, -1), range);
  assert.deepEqual(rangeShowing(range, 200), { from: 200 - STREAM_STEP, to: 200 + STREAM_STEP });
});
