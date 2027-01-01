import { expect, test } from "vitest";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { reminderMessage } from "@/features/calendar/reminders";

const startUtc = Date.parse("2026-12-02T09:00:00Z");

function bodyOf(change: Partial<EventOccurrence>): { body: string; uploaded: string } {
  const occurrence: EventOccurrence = {
    key: "standup",
    eventId: "standup",
    seriesId: null,
    calendarId: "cal",
    originalStart: null,
    start: { kind: "utc", local: "2026-12-02T09:00:00" },
    end: { kind: "utc", local: "2026-12-02T10:00:00" },
    startUtc,
    endUtc: startUtc + 3_600_000,
    title: "Standup",
    location: "",
    description: "",
    status: "confirmed",
    recurring: false,
    editable: true,
    noteId: null,
    taskId: null,
    reminders: [10],
    ...change,
  };
  const message = reminderMessage({ id: "r", occurrence, minutes: 10, at: startUtc - 600_000 });
  return { body: message.body, uploaded: JSON.stringify(message) };
}

test("a reminder names the call and never carries its link", () => {
  const call = bodyOf({
    location: "Microsoft Teams Meeting",
    description: "Join<https://teams.microsoft.com/meet/123?p=secret>",
  });
  expect(call.body).toMatch(/^In 10 minutes, \d\d:\d\d · Teams call$/);
  expect(call.uploaded).not.toMatch(/teams\.microsoft|secret/);
});

test("a reminder without a call only says when", () => {
  expect(bodyOf({ location: "Room 4" }).body).toMatch(/^In 10 minutes, \d\d:\d\d$/);
});
