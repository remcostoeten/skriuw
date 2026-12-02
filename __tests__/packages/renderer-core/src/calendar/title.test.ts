import assert from "node:assert/strict";
import { test } from "vitest";
import {
  calendarStepUnit,
  calendarTitle,
  isoWeekNumber,
} from "@skriuw/renderer-core/calendar/title";

test("toolbar titles per view", () => {
  assert.deepEqual(calendarTitle("week", "2026-12-02"), {
    main: "30 Nov – 6 Dec",
    detail: "Week 49",
  });
  assert.deepEqual(calendarTitle("week", "2026-12-09"), { main: "7 – 13 Dec", detail: "Week 50" });
  assert.deepEqual(calendarTitle("month", "2026-12-05"), { main: "December", detail: "2026" });
  assert.deepEqual(calendarTitle("day", "2026-11-30"), { main: "Mon 30 Nov", detail: "2026" });
  assert.deepEqual(calendarTitle("agenda", "2026-11-30"), {
    main: "Agenda",
    detail: "from Mon 30 Nov",
  });
});

test("ISO week numbers across year boundaries", () => {
  assert.equal(isoWeekNumber("2026-01-01"), 1);
  assert.equal(isoWeekNumber("2026-12-31"), 53);
  assert.equal(isoWeekNumber("2027-01-01"), 53);
  assert.equal(isoWeekNumber("2024-12-30"), 1);
  assert.equal(isoWeekNumber("2021-01-03"), 53);
});

test("step units follow the view", () => {
  assert.equal(calendarStepUnit("day"), "day");
  assert.equal(calendarStepUnit("week"), "week");
  assert.equal(calendarStepUnit("agenda"), "week");
  assert.equal(calendarStepUnit("month"), "month");
});
