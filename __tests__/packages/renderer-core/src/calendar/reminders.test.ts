import assert from "node:assert/strict";
import { test } from "vitest";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { dueReminders, reminderText } from "@skriuw/renderer-core/calendar/reminders";

function occurrence(
  key: string,
  start: string,
  reminders: number[],
  status: EventOccurrence["status"] = "confirmed",
): EventOccurrence {
  const startUtc = Date.parse(start);
  return {
    key,
    eventId: key,
    seriesId: null,
    calendarId: "cal",
    originalStart: null,
    start: { kind: "utc", local: start.slice(0, 19) },
    end: { kind: "utc", local: start.slice(0, 19) },
    startUtc,
    endUtc: startUtc + 3_600_000,
    title: key,
    location: "",
    status,
    recurring: false,
    editable: true,
    noteId: null,
    taskId: null,
    reminders,
  };
}

test("reminders fire once inside their window, earliest first", () => {
  const nine = Date.parse("2026-12-02T09:00:00Z");
  const due = dueReminders(
    [
      occurrence("standup", "2026-12-02T09:00:00Z", [10, 0, 10]),
      occurrence("lunch", "2026-12-02T12:00:00Z", [10]),
      occurrence("gone", "2026-12-02T09:05:00Z", [5], "cancelled"),
    ],
    nine - 11 * 60_000,
    nine,
  );
  assert.deepEqual(
    due.map((reminder) => [reminder.occurrence.key, reminder.minutes]),
    [
      ["standup", 10],
      ["standup", 0],
    ],
  );
  assert.equal(reminderText(due[0]!, "09:00"), "In 10 minutes, 09:00");
  assert.equal(reminderText(due[1]!, "09:00"), "Now, 09:00");
});
