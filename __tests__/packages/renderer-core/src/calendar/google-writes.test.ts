import assert from "node:assert/strict";
import { test } from "vitest";
import type { CalendarEvent, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { newEventDraft } from "@skriuw/renderer-core/calendar/editing";
import { googleDelete, googleSave } from "@skriuw/renderer-core/calendar/google-writes";

const master: CalendarEvent = {
  id: "gc1-abc",
  calendarId: "gc1",
  uid: "abc",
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
  link: { noteId: null, taskId: null },
  createdAt: 1,
  updatedAt: 1,
};

const third: EventOccurrence = {
  key: "gc1-abc@2026-12-15T09:00:00",
  eventId: "gc1-abc",
  seriesId: "gc1-abc",
  calendarId: "gc1",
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

test("one date of a Google series is changed and deleted by its date", () => {
  const draft = { ...newEventDraft("2026-12-15", 11, "gc1", "UTC"), title: "Later" };
  const target = { master, current: master, occurrence: third };
  const saved = googleSave(draft, target, "one");
  assert.equal(saved.kind, "updateDate");
  assert.ok(saved.kind === "updateDate");
  assert.equal(saved.originalStart, "2026-12-15T09:00:00");
  assert.equal(saved.time.rrule, null);
  assert.deepEqual(googleDelete(target, "one"), {
    kind: "deleteDate",
    seriesId: "gc1-abc",
    originalStart: "2026-12-15T09:00:00",
  });
});

test("a title change of all dates keeps the series time", () => {
  const draft = {
    ...newEventDraft("2026-12-15", 9, "gc1", "UTC"),
    title: "Retro",
    repeat: "weekly" as const,
  };
  const saved = googleSave(draft, { master, current: master, occurrence: third }, "all");
  assert.deepEqual(saved, {
    kind: "update",
    eventId: "gc1-abc",
    time: null,
    details: { ...master.details, title: "Retro" },
  });
});
