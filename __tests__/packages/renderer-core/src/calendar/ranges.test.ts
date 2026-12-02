import assert from "node:assert/strict";
import { test } from "vitest";
import type { CalendarRange, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { createCalendarRanges, occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";

function occurrence(key: string, start: string, end: string): EventOccurrence {
  return {
    key,
    eventId: key,
    seriesId: null,
    calendarId: "cal",
    originalStart: null,
    start: { kind: "utc", local: start },
    end: { kind: "utc", local: end },
    startUtc: Date.parse(`${start}Z`),
    endUtc: Date.parse(`${end}Z`),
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

function deferred() {
  const reads: { from: string; resolve: (range: CalendarRange) => void }[] = [];
  return {
    reads,
    read: (from: string, to: string, zone: string) =>
      new Promise<CalendarRange>((resolve) => {
        reads.push({
          from,
          resolve: (range) => resolve({ ...range, from, to, zone }),
        });
      }),
  };
}

function range(occurrences: EventOccurrence[]): CalendarRange {
  return { from: "", to: "", zone: "UTC", calendars: [], occurrences, problems: [] };
}

function flush(): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("loads each month once and filters by day", async () => {
  const backend = deferred();
  const ranges = createCalendarRanges({ read: backend.read, zone: () => "UTC" });
  ranges.ensure("2026-11-30", "2026-12-07");
  ranges.ensure("2026-12-01", "2026-12-02");
  assert.deepEqual(
    backend.reads.map((read) => read.from),
    ["2026-11-01", "2026-12-01"],
  );
  backend.reads[1]!.resolve(
    range([
      occurrence("a", "2026-12-01T09:00:00", "2026-12-01T10:00:00"),
      occurrence("b", "2026-12-20T09:00:00", "2026-12-20T10:00:00"),
    ]),
  );
  await flush();
  assert.deepEqual(
    ranges.occurrences("2026-12-01", "2026-12-08").map((item) => item.key),
    ["a"],
  );
  assert.equal(
    ranges.occurrences("2026-12-01", "2026-12-08"),
    ranges.occurrences("2026-12-01", "2026-12-08"),
  );
  assert.equal(ranges.findOccurrence("a")?.title, "a");
  assert.equal(ranges.findOccurrence("b")?.title, "b");
  assert.equal(ranges.findOccurrence("missing"), null);
});

test("a read that an invalidate overtook is read again", async () => {
  const backend = deferred();
  const ranges = createCalendarRanges({ read: backend.read, zone: () => "UTC" });
  ranges.ensure("2026-12-01", "2026-12-02");
  backend.reads[0]!.resolve(range([]));
  await flush();
  ranges.invalidate();
  ranges.invalidate();
  backend.reads[1]!.resolve(
    range([occurrence("old", "2026-12-01T09:00:00", "2026-12-01T10:00:00")]),
  );
  await flush();
  assert.equal(ranges.occurrences("2026-12-01", "2026-12-02").length, 0);
  backend.reads
    .at(-1)!
    .resolve(range([occurrence("new", "2026-12-01T09:00:00", "2026-12-01T10:00:00")]));
  await flush();
  assert.deepEqual(
    ranges.occurrences("2026-12-01", "2026-12-02").map((item) => item.key),
    ["new"],
  );
});

test("an all-day event ends the day before its end date", () => {
  const party: EventOccurrence = {
    ...occurrence("party", "2026-12-24T00:00:00", "2026-12-26T00:00:00"),
    start: { kind: "date", date: "2026-12-24" },
    end: { kind: "date", date: "2026-12-26" },
  };
  assert.deepEqual(occurrenceDays(party, "UTC"), ["2026-12-24", "2026-12-25"]);
  assert.deepEqual(
    occurrenceDays(occurrence("late", "2026-12-01T23:00:00", "2026-12-02T00:00:00"), "UTC"),
    ["2026-12-01", "2026-12-01"],
  );
});
