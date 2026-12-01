import assert from "node:assert/strict";
import { test } from "vitest";
import { monthGrid } from "@skriuw/renderer-core/journal/dates";
import { boardDays, monthShowing } from "@/features/journal/views/month-days";

const TODAY = "2026-12-01";
const DECEMBER = { year: 2026, month: 11 };
const OCTOBER = { year: 2026, month: 9 };

test("the current month ends with this week and fills up from the month before", () => {
  const days = boardDays(DECEMBER, TODAY);
  assert.equal(days.length, 35);
  assert.equal(days[0]?.key, "2026-11-02");
  assert.equal(days.at(-1)?.key, "2026-12-06");
  assert.equal(days[0]?.inMonth, false);
});

test("a month that has run five weeks shows all of them", () => {
  const days = boardDays(DECEMBER, "2026-12-31");
  assert.equal(days[0]?.key, "2026-11-30");
  assert.equal(days.at(-1)?.key, "2027-01-03");
});

test("other months show their own weeks", () => {
  assert.deepEqual(boardDays(OCTOBER, TODAY), monthGrid(OCTOBER));
});

test("the month moves only when the day is off the board", () => {
  assert.equal(monthShowing(DECEMBER, "2026-11-20", TODAY), DECEMBER);
  assert.deepEqual(monthShowing(DECEMBER, "2026-10-14", TODAY), OCTOBER);
  assert.deepEqual(monthShowing(DECEMBER, "2026-12-25", TODAY), DECEMBER);
});
