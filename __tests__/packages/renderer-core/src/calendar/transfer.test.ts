import assert from "node:assert/strict";
import { test } from "vitest";
import type { CalendarEvent, CalendarRecord } from "@skriuw/renderer-core/contracts/workspace";
import { calendarMoveSteps, movesInPlace } from "@skriuw/renderer-core/calendar/transfer";

const master: CalendarEvent = {
  id: "event1",
  calendarId: "home",
  uid: "event1@skriuw.com",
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
  details: { title: "Standup", location: "", description: "", reminders: [], transparency: "busy" },
  status: { status: "confirmed" },
  link: { noteId: "note1", taskId: null },
  createdAt: 1,
  updatedAt: 1,
};

function calendar(id: string, kind: string, connectionId: string | null = null): CalendarRecord {
  return {
    id,
    name: id,
    color: "blue",
    kind,
    access: "owner",
    connectionId,
    remoteCalendarId: connectionId ? `${id}@remote` : null,
    defaultZone: "UTC",
    defaultReminders: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

const home = calendar("home", "local");
const work = calendar("work", "local");
const personal = calendar("gc1-personal", "google", "gc1");
const family = calendar("gc1-family", "google", "gc1");
const other = calendar("gc2-team", "google", "gc2");
const content = {
  time: master.time,
  details: { ...master.details, title: "Daily" },
  status: "tentative" as const,
};

test("a move between local calendars changes only the calendar group", () => {
  assert.deepEqual(calendarMoveSteps(master, content, home, work, "new", 5), [
    [
      {
        type: "update_calendar_event",
        id: "event1",
        change: { group: "calendar", calendarId: "work" },
        at: 5,
      },
    ],
  ]);
});

test("a move inside one Google account uses the Google move", () => {
  assert.equal(movesInPlace(personal, family), true);
  assert.deepEqual(calendarMoveSteps(master, content, personal, family, "new", 5), [
    { kind: "move", eventId: "event1", calendarId: "gc1-family" },
  ]);
});

test("a move to Google creates there before it deletes the local event", () => {
  assert.deepEqual(calendarMoveSteps(master, content, home, personal, "new", 5), [
    {
      kind: "create",
      calendarId: "gc1-personal",
      time: content.time,
      details: content.details,
      status: "tentative",
    },
    [{ type: "delete_calendar_event", id: "event1", at: 5 }],
  ]);
});

test("a move from Google stores a new local event with the edited content", () => {
  const [create, remove] = calendarMoveSteps(master, content, personal, work, "new", 5);
  assert.ok(Array.isArray(create));
  const operation = create[0];
  assert.equal(operation?.type, "create_calendar_event");
  if (operation?.type !== "create_calendar_event") return;
  assert.equal(operation.event.calendarId, "work");
  assert.equal(operation.event.id, "new");
  assert.equal(operation.event.details.title, "Daily");
  assert.equal(operation.event.time.rrule, "FREQ=WEEKLY");
  assert.equal(operation.event.status.status, "tentative");
  assert.deepEqual(remove, { kind: "delete", eventId: "event1" });
});

test("a move between two Google accounts copies and deletes", () => {
  assert.equal(movesInPlace(personal, other), false);
  const steps = calendarMoveSteps(master, content, personal, other, "new", 5);
  assert.deepEqual(steps, [
    {
      kind: "create",
      calendarId: "gc2-team",
      time: content.time,
      details: content.details,
      status: "tentative",
    },
    { kind: "delete", eventId: "event1" },
  ]);
});

test("a move to the same calendar writes nothing", () => {
  assert.deepEqual(calendarMoveSteps(master, content, home, home, "new", 5), []);
});

test("Outlook and Apple calendars of one account copy and delete instead of moving", () => {
  for (const kind of ["outlook", "caldav"]) {
    const from = calendar("work", kind, "acct");
    const to = calendar("home", kind, "acct");
    assert.equal(movesInPlace(from, to), false);
    const steps = calendarMoveSteps(
      master,
      { time: master.time, details: master.details, status: "confirmed" },
      from,
      to,
      "copy1",
      5,
    );
    assert.deepEqual(
      steps.map((step) => (Array.isArray(step) ? "local" : step.kind)),
      ["create", "delete"],
    );
  }
});

test("a read-only calendar is never written to, as the source or the target of a move", () => {
  for (const kind of ["ics", "google", "outlook", "caldav"]) {
    const link: CalendarRecord = { ...calendar("link", kind, "gc1"), access: "reader" };
    for (const writable of [home, personal]) {
      assert.deepEqual(calendarMoveSteps(master, content, writable, link, "new", 5), []);
      assert.deepEqual(calendarMoveSteps(master, content, link, writable, "new", 5), []);
    }
  }
});
