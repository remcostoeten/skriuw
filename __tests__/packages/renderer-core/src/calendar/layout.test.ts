import assert from "node:assert/strict";
import { test } from "vitest";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import {
  formatClock,
  occurrencesByDay,
  placeColumns,
  snapMinute,
} from "@skriuw/renderer-core/calendar/layout";

function occurrence(key: string, start: string, end: string, allDay = false): EventOccurrence {
  return {
    key,
    eventId: key,
    seriesId: null,
    calendarId: "cal",
    originalStart: null,
    start: allDay ? { kind: "date", date: start } : { kind: "utc", local: start },
    end: allDay ? { kind: "date", date: end } : { kind: "utc", local: end },
    startUtc: Date.parse(allDay ? `${start}T00:00:00Z` : `${start}Z`),
    endUtc: Date.parse(allDay ? `${end}T00:00:00Z` : `${end}Z`),
    title: key,
    location: "",
    status: "confirmed",
    recurring: false,
    editable: true,
    noteId: null,
    taskId: null,
    reminders: [],
  };
}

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
  assert.equal(formatClock(-10), "00:00");
  assert.equal(formatClock(1500), "24:00");
});

test("occurrencesByDay buckets multi-day all-day and midnight-spanning timed events in one pass", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
  const items = [
    occurrence("trip", "2026-12-01", "2026-12-03", true),
    occurrence("overnight", "2026-12-01T22:30:00", "2026-12-02T01:15:00"),
    occurrence("morning", "2026-12-02T00:30:00", "2026-12-02T02:00:00"),
    occurrence("outside", "2026-12-05T09:00:00", "2026-12-05T10:00:00"),
  ];
  const byDay = occurrencesByDay(items, days, "UTC");
  assert.deepEqual(
    byDay.get("2026-12-01")!.allDay.map((item) => item.key),
    ["trip"],
  );
  assert.deepEqual(
    byDay.get("2026-12-02")!.allDay.map((item) => item.key),
    ["trip"],
  );
  assert.equal(byDay.get("2026-12-03")!.allDay.length, 0);
  assert.equal(byDay.get("2026-12-03")!.timed.length, 0);

  const day1Timed = byDay.get("2026-12-01")!.timed;
  assert.equal(day1Timed.length, 1);
  assert.equal(day1Timed[0]!.startMinute, 22 * 60 + 30);
  assert.equal(day1Timed[0]!.endMinute, 1440);

  const day2Timed = byDay.get("2026-12-02")!.timed;
  assert.equal(day2Timed.length, 2);
  const byKey = new Map(day2Timed.map((item) => [item.occurrence.key, item]));
  assert.equal(byKey.get("overnight")!.startMinute, 0);
  assert.equal(byKey.get("overnight")!.endMinute, 75);
  assert.equal(byKey.get("overnight")!.columns, 2);
  assert.equal(byKey.get("morning")!.columns, 2);
});

test("snapMinute rounds to step and clamps into day bounds", () => {
  assert.equal(snapMinute(547, 15), 540);
  assert.equal(snapMinute(548, 15), 555);
  assert.equal(snapMinute(-20, 15), 0);
  assert.equal(snapMinute(1500, 15), 1440);
});
