import assert from "node:assert/strict";
import { test } from "vitest";
import type { CalendarEvent, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import {
  createEventOperations,
  deleteOneDateOperations,
  draftTime,
  newEventDraft,
  repeatOf,
  updateAllDatesOperations,
  updateOneDateOperations,
  validateDraft,
} from "@skriuw/renderer-core/calendar/editing";

const master: CalendarEvent = {
  id: "weekly",
  calendarId: "cal",
  uid: "weekly@skriuw.com",
  seriesId: null,
  originalStart: null,
  splitFrom: null,
  time: {
    start: { kind: "zoned", local: "2026-12-01T09:00:00", tz: "UTC" },
    end: { kind: "zoned", local: "2026-12-01T10:00:00", tz: "UTC" },
    rrule: "FREQ=WEEKLY",
    rdates: [],
    exdates: [],
  },
  details: {
    title: "Standup",
    location: "",
    description: "",
    reminders: [10],
    transparency: "busy",
  },
  status: { status: "confirmed" },
  link: { noteId: null, taskId: null },
  createdAt: 1,
  updatedAt: 1,
};

const third: EventOccurrence = {
  key: "weekly@2026-12-15T09:00:00",
  eventId: "weekly",
  seriesId: "weekly",
  calendarId: "cal",
  originalStart: "2026-12-15T09:00:00",
  start: { kind: "zoned", local: "2026-12-15T09:00:00", tz: "UTC" },
  end: { kind: "zoned", local: "2026-12-15T10:00:00", tz: "UTC" },
  startUtc: Date.parse("2026-12-15T09:00:00Z"),
  endUtc: Date.parse("2026-12-15T10:00:00Z"),
  title: "Standup",
  location: "",
  status: "confirmed",
  recurring: true,
  editable: true,
  noteId: null,
  taskId: null,
  reminders: [],
};

test("a first event also creates a calendar", () => {
  const draft = { ...newEventDraft("2026-12-02", 9, "calendar", "UTC"), title: " Lunch " };
  const operations = createEventOperations(draft, [], "e1", 5);
  assert.deepEqual(
    operations.map((operation) => operation.type),
    ["create_calendar", "create_calendar_event"],
  );
  const created = operations[1];
  assert.ok(created?.type === "create_calendar_event");
  assert.equal(created.event.details.title, "Lunch");
  assert.deepEqual(created.event.time.start, {
    kind: "zoned",
    local: "2026-12-02T09:00:00",
    tz: "UTC",
  });
});

test("an all-day draft stores an exclusive end date", () => {
  const draft = newEventDraft("2026-12-24", null, "cal", "UTC");
  const time = draftTime({ ...draft, endDay: "2026-12-25" });
  assert.deepEqual(time.end, { kind: "date", date: "2026-12-26" });
  assert.equal(
    validateDraft({ ...draft, endDay: "2026-12-23" }),
    "The end date is before the start date.",
  );
  assert.equal(repeatOf("FREQ=WEEKLY;BYDAY=MO"), "custom");
});

test("editing all dates from the third keeps the series start", () => {
  const draft = {
    ...newEventDraft("2026-12-15", 10, "cal", "UTC"),
    title: "Standup",
    repeat: "weekly" as const,
  };
  const operations = updateAllDatesOperations(master, third, draft, 7);
  const time = operations.find(
    (operation) => operation.type === "update_calendar_event" && operation.change.group === "time",
  );
  assert.ok(time?.type === "update_calendar_event" && time.change.group === "time");
  assert.deepEqual(time.change.time.start, {
    kind: "zoned",
    local: "2026-12-01T10:00:00",
    tz: "UTC",
  });
});

test("one date becomes an override and a delete cancels it", () => {
  const draft = { ...newEventDraft("2026-12-15", 11, "cal", "UTC"), title: "Moved" };
  const [created] = updateOneDateOperations(master, master, third, draft, "o1", 8);
  assert.ok(created?.type === "create_calendar_event");
  assert.equal(created.event.seriesId, "weekly");
  assert.equal(created.event.originalStart, "2026-12-15T09:00:00");
  assert.equal(created.event.time.rrule, null);
  const [cancelled] = deleteOneDateOperations(master, master, third, "o2", 9);
  assert.ok(cancelled?.type === "create_calendar_event");
  assert.equal(cancelled.event.status.status, "cancelled");
});
