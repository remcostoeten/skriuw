import assert from "node:assert/strict";
import { test } from "vitest";
import { shiftDay } from "@skriuw/renderer-core/journal/dates";
import { sevenDays } from "@/features/journal/views/page-days";

const TODAY = "2026-12-01";

test("the strip ends on today, so the first of a month still shows earlier days", () => {
  const days = sevenDays(TODAY, TODAY);
  assert.equal(days[0], "2026-11-25");
  assert.equal(days.at(-1), TODAY);
});

test("every day in a window gives the same window", () => {
  for (const offset of [0, -1, -6]) {
    assert.deepEqual(sevenDays(shiftDay(TODAY, offset), TODAY), sevenDays(TODAY, TODAY));
  }
  assert.equal(sevenDays(shiftDay(TODAY, -7), TODAY).at(-1), "2026-11-24");
  assert.equal(sevenDays(shiftDay(TODAY, 1), TODAY)[0], "2026-12-02");
});

test("windows always contain the selected day, across clock changes", () => {
  for (let offset = -400; offset <= 400; offset += 1) {
    const day = shiftDay(TODAY, offset);
    assert.ok(sevenDays(day, TODAY).includes(day), day);
  }
});
