import assert from "node:assert/strict";
import { test } from "vitest";
import type {
  CalendarEvent,
  CalendarRecord,
  EventOccurrence,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  createCalendarOperation,
  createEventOperations,
  DEFAULT_CALENDAR_ID,
  deleteCalendarOperation,
  deleteOneDateOperations,
  draftFromOccurrence,
  draftTime,
  duplicateEventDraft,
  followingTail,
  isFirstDate,
  movedOccurrenceDraft,
  newEventDraft,
  newEventRangeDraft,
  pastedEventDraft,
  recolorCalendarOperation,
  renameCalendarOperation,
  repeatOf,
  updateAllDatesOperations,
  updateEventOperations,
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

test("an event for the missing default calendar creates it next to read-only ones", () => {
  const feed: CalendarRecord = {
    id: "feed",
    kind: "ics",
    access: "reader",
    connectionId: "link",
    remoteCalendarId: "feed",
    name: "Feed",
    color: "teal",
    defaultZone: "UTC",
    defaultReminders: [],
    createdAt: 1,
    updatedAt: 1,
  };
  const draft = newEventDraft("2026-12-02", 9, DEFAULT_CALENDAR_ID, "UTC");
  const [calendar, event] = createEventOperations(draft, [feed], "e1", 5);
  assert.ok(calendar?.type === "create_calendar");
  assert.equal(calendar.calendar.id, DEFAULT_CALENDAR_ID);
  assert.ok(event?.type === "create_calendar_event");
  assert.equal(event.event.calendarId, DEFAULT_CALENDAR_ID);

  const existing: CalendarRecord = {
    ...feed,
    id: DEFAULT_CALENDAR_ID,
    kind: "local",
    access: "owner",
    connectionId: null,
    remoteCalendarId: null,
  };
  assert.deepEqual(
    createEventOperations(draft, [feed, existing], "e2", 5).map((operation) => operation.type),
    ["create_calendar_event"],
  );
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

test("newEventRangeDraft handles 15-minute ranges, midnight rollover, and multi-day all-day", () => {
  const timed = newEventRangeDraft(
    { day: "2026-12-02", startMinute: 9 * 60 + 15, endMinute: 10 * 60 + 45 },
    "cal",
    "UTC",
  );
  assert.equal(timed.allDay, false);
  assert.equal(timed.startDay, "2026-12-02");
  assert.equal(timed.endDay, "2026-12-02");
  assert.equal(timed.startTime, "09:15");
  assert.equal(timed.endTime, "10:45");

  const late = newEventRangeDraft(
    { day: "2026-12-02", startMinute: 23 * 60 + 30, endMinute: 24 * 60 },
    "cal",
    "UTC",
  );
  assert.equal(late.startDay, "2026-12-02");
  assert.equal(late.endDay, "2026-12-03");
  assert.equal(late.startTime, "23:30");
  assert.equal(late.endTime, "00:00");

  const multiDay = newEventRangeDraft(
    { day: "2026-12-02", endDay: "2026-12-04", allDay: true },
    "cal",
    "UTC",
  );
  assert.equal(multiDay.allDay, true);
  assert.equal(multiDay.startDay, "2026-12-02");
  assert.equal(multiDay.endDay, "2026-12-04");
  assert.equal(validateDraft(multiDay), null);
});

test("movedOccurrenceDraft supports timed move/resize, day shifts, and moving to a day", () => {
  const resized = movedOccurrenceDraft(
    third,
    master,
    { kind: "timed", day: "2026-12-16", startMinute: 11 * 60 + 15, endMinute: 12 * 60 + 45 },
    "UTC",
    "Notes",
  );
  assert.equal(resized.startDay, "2026-12-16");
  assert.equal(resized.endDay, "2026-12-16");
  assert.equal(resized.startTime, "11:15");
  assert.equal(resized.endTime, "12:45");
  assert.equal(resized.title, "Standup");
  assert.equal(resized.description, "Notes");

  const shifted = movedOccurrenceDraft(third, master, { kind: "shiftDays", days: 7 }, "UTC", "");
  assert.equal(shifted.startDay, "2026-12-22");
  assert.equal(shifted.endDay, "2026-12-22");
  assert.equal(shifted.startTime, "09:00");
  assert.equal(shifted.endTime, "10:00");

  const multiDayAllDay: EventOccurrence = {
    ...third,
    start: { kind: "date", date: "2026-12-10" },
    end: { kind: "date", date: "2026-12-13" },
    startUtc: Date.parse("2026-12-10T00:00:00Z"),
    endUtc: Date.parse("2026-12-13T00:00:00Z"),
  };
  const movedAllDay = movedOccurrenceDraft(
    multiDayAllDay,
    null,
    { kind: "moveToDay", day: "2026-12-15" },
    "UTC",
    "",
  );
  assert.equal(movedAllDay.allDay, true);
  assert.equal(movedAllDay.startDay, "2026-12-15");
  assert.equal(movedAllDay.endDay, "2026-12-17");
});

test("duplicateEventDraft strips recurrence and calendar CRUD ops produce valid operations", () => {
  const copy = duplicateEventDraft(third, master, "UTC", "Body");
  assert.equal(copy.repeat, "none");
  assert.equal(copy.rrule, null);
  assert.equal(copy.title, "Standup");
  assert.equal(copy.description, "Body");

  const created = createCalendarOperation("work", "  Work  ", "green", "UTC", 10);
  assert.equal(created.type, "create_calendar");
  assert.equal(created.calendar.name, "Work");
  assert.equal(created.calendar.color, "green");

  const renamed = renameCalendarOperation("work", " ", 11);
  assert.equal(renamed.type, "update_calendar");
  assert.deepEqual(renamed.change, { field: "name", name: "Calendar" });

  const recolored = recolorCalendarOperation("work", "purple", 12);
  assert.equal(recolored.type, "update_calendar");
  assert.deepEqual(recolored.change, { field: "color", color: "purple" });

  const deleted = deleteCalendarOperation("work", 13);
  assert.deepEqual(deleted, { type: "delete_calendar", id: "work", at: 13 });
});

test("status, show as and link changes write their own groups", () => {
  const draft = {
    ...draftFromOccurrence(third, master, "UTC", ""),
    reminders: null,
    transparency: "free" as const,
    status: "tentative" as const,
    link: { noteId: "note1", taskId: null },
  };
  const operations = updateEventOperations(master, draft, 5, true);
  const groups = operations.map((operation) =>
    operation.type === "update_calendar_event" ? operation.change : null,
  );
  assert.deepEqual(groups, [
    { group: "details", details: { ...master.details, transparency: "free" } },
    { group: "status", status: { status: "tentative" } },
    { group: "link", link: { noteId: "note1", taskId: null } },
  ]);
});

test("an unchanged status and link write nothing", () => {
  const draft = {
    ...draftFromOccurrence(third, master, "UTC", ""),
    reminders: null,
    transparency: "busy" as const,
    status: "confirmed" as const,
    link: { noteId: null, taskId: null },
  };
  assert.deepEqual(updateEventOperations(master, draft, 5, true), []);
});

test("a new event takes the draft's status, show as and link", () => {
  const draft = {
    ...newEventDraft("2026-12-02", 9, "cal", "UTC"),
    transparency: "free" as const,
    status: "tentative" as const,
    link: { noteId: null, taskId: "task1" },
  };
  const [operation] = createEventOperations(draft, [], "id", 5).slice(-1);
  assert.equal(operation?.type, "create_calendar_event");
  if (operation?.type !== "create_calendar_event") return;
  assert.equal(operation.event.details.transparency, "free");
  assert.deepEqual(operation.event.status, { status: "tentative" });
  assert.deepEqual(operation.event.link, { noteId: null, taskId: "task1" });
});

test("the following tail starts at the edited date with the edits", () => {
  const draft = { ...draftFromOccurrence(third, master, "UTC", ""), title: "Sync" };
  const tail = followingTail(master, draft, "tail", 5);
  assert.equal(tail.id, "tail");
  assert.equal(tail.uid, "tail@skriuw.com");
  assert.equal(tail.splitFrom, null);
  assert.equal(tail.details.title, "Sync");
  assert.deepEqual(tail.time.start, { kind: "zoned", local: "2026-12-15T09:00:00", tz: "UTC" });
  assert.equal(tail.time.rrule, "FREQ=WEEKLY");
});

test("only the series start is its first date", () => {
  assert.equal(isFirstDate(master, third), false);
  assert.equal(isFirstDate(master, { ...third, originalStart: "2026-12-01T09:00:00" }), true);
});

test("a paste on a time slot starts there, keeps the length and does not repeat", () => {
  const pasted = pastedEventDraft(
    third,
    master,
    { kind: "slot", day: "2026-12-20", startMinute: 14 * 60 + 30 },
    "UTC",
    "Body",
  );
  assert.equal(pasted.startDay, "2026-12-20");
  assert.equal(pasted.startTime, "14:30");
  assert.equal(pasted.endTime, "15:30");
  assert.equal(pasted.repeat, "none");
  assert.equal(pasted.rrule, null);
  assert.equal(pasted.description, "Body");
});

test("a paste on a day keeps the time of day", () => {
  const pasted = pastedEventDraft(third, master, { kind: "day", day: "2026-12-24" }, "UTC", "");
  assert.equal(pasted.startDay, "2026-12-24");
  assert.equal(pasted.startTime, "09:00");
  assert.equal(pasted.endTime, "10:00");
});

test("making a single event weekly stores a weekly rule on it", () => {
  const single: CalendarEvent = { ...master, id: "single", time: { ...master.time, rrule: null } };
  const shown: EventOccurrence = {
    ...third,
    key: "single",
    eventId: "single",
    seriesId: null,
    recurring: false,
  };
  const draft = draftFromOccurrence(shown, single, "UTC", "");
  const operations = updateEventOperations(single, { ...draft, repeat: "weekly", rrule: null }, 5);
  const timeChange = operations.find(
    (operation) => operation.type === "update_calendar_event" && operation.change.group === "time",
  );
  assert.ok(timeChange?.type === "update_calendar_event" && timeChange.change.group === "time");
  assert.equal(timeChange.change.time.rrule, "FREQ=WEEKLY");
});

test("a timed range dragged across days repeats daily on each of them", () => {
  const draft = newEventRangeDraft(
    { day: "2026-12-07", startMinute: 9 * 60, endMinute: 10 * 60, repeatDays: 5 },
    "cal",
    "UTC",
  );
  assert.equal(draft.startDay, "2026-12-07");
  assert.equal(draft.endDay, "2026-12-07");
  assert.equal(draftTime(draft).rrule, "FREQ=DAILY;COUNT=5");
  const single = newEventRangeDraft(
    { day: "2026-12-07", startMinute: 540, endMinute: 600 },
    "cal",
    "UTC",
  );
  assert.equal(draftTime(single).rrule, null);
});
