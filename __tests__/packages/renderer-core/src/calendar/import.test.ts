import assert from "node:assert/strict";
import { test } from "vitest";
import type { CalendarEvent } from "@skriuw/renderer-core/contracts/workspace";
import { importOperations } from "@skriuw/renderer-core/calendar/import";

function event(id: string, seriesId: string | null): CalendarEvent {
  return {
    id,
    calendarId: "",
    uid: `${id}@example.com`,
    seriesId,
    originalStart: seriesId === null ? null : "2026-12-08",
    splitFrom: null,
    time: {
      start: { kind: "date", date: "2026-12-01" },
      end: { kind: "date", date: "2026-12-02" },
      rrule: null,
      rdates: [],
      exdates: [],
    },
    details: { title: id, location: "", description: "", reminders: [], transparency: "busy" },
    status: { status: "confirmed" },
    link: { noteId: null, taskId: null },
    createdAt: 1,
    updatedAt: 1,
  };
}

test("a file becomes a calendar and batches of at most 100 events, masters first", () => {
  const events = [
    event("override", "m0"),
    ...Array.from({ length: 150 }, (_, index) => event(`m${index}`, null)),
  ];
  const operations = importOperations("cal", " Work ", events, "UTC", "teal", 9);
  assert.deepEqual(
    operations.map((operation) => operation.type),
    ["create_calendar", "import_calendar_events", "import_calendar_events"],
  );
  const [created, first, second] = operations;
  assert.ok(created?.type === "create_calendar" && created.calendar.name === "Work");
  assert.ok(first?.type === "import_calendar_events" && first.events.length === 100);
  assert.ok(second?.type === "import_calendar_events" && second.events.length === 51);
  const override = second.events.at(-1);
  assert.equal(override?.details.title, "override");
  const master = first.events.find((item) => item.details.title === "m0");
  assert.equal(override?.seriesId, master?.id);
  assert.notEqual(master?.id, "m0");
  assert.ok(first.events.every((item) => item.calendarId === "cal"));
});
