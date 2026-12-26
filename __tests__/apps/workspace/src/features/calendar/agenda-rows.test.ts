import assert from "node:assert/strict";
import { test } from "vitest";
import { occurrencesByDay } from "@skriuw/renderer-core/calendar/layout";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import type { TaskRow } from "@skriuw/renderer-core/tasks/rows";
import {
  agendaDayCount,
  agendaTasksByDay,
  joinAgendaSpans,
  tasksDueByDay,
} from "@/features/calendar/agenda-rows";

function allDay(
  key: string,
  start: string,
  end: string,
  series: { seriesId: string | null; title: string },
): EventOccurrence {
  return {
    key,
    eventId: key,
    seriesId: series.seriesId,
    calendarId: "calendar",
    originalStart: null,
    start: { kind: "date", date: start },
    end: { kind: "date", date: end },
    startUtc: Date.parse(`${start}T00:00:00Z`),
    endUtc: Date.parse(`${end}T00:00:00Z`),
    title: series.title,
    location: "",
    status: "confirmed",
    recurring: series.seriesId !== null,
    editable: true,
    noteId: null,
    taskId: null,
    reminders: [],
  };
}

function timed(key: string, startUtc: string, endUtc: string): EventOccurrence {
  return {
    key,
    eventId: key,
    seriesId: null,
    calendarId: "calendar",
    originalStart: null,
    start: { kind: "utc", local: startUtc },
    end: { kind: "utc", local: endUtc },
    startUtc: Date.parse(startUtc),
    endUtc: Date.parse(endUtc),
    title: "Overnight",
    location: "",
    status: "confirmed",
    recurring: false,
    editable: true,
    noteId: null,
    taskId: null,
    reminders: [],
  };
}

function task(id: string, dueDate: string | null, done = false): TaskRow {
  return {
    id,
    title: id,
    status: done ? "done" : "todo",
    done,
    priority: "none",
    dueDate,
    description: "",
    tags: [],
    link: "none",
    noteId: null,
    noteTitle: null,
    folderTitle: null,
    blockId: null,
    recurrence: null,
    subtasksDone: 0,
    subtasksTotal: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

test("agendaDayCount counts both ends", () => {
  assert.equal(agendaDayCount("2027-01-20", "2027-01-20"), 1);
  assert.equal(agendaDayCount("2027-01-30", "2027-02-02"), 4);
});

test("a multi-day event becomes one span", () => {
  const spans = joinAgendaSpans(
    [allDay("trip", "2027-01-20", "2027-01-24", { seriesId: null, title: "Trip" })],
    "UTC",
  );
  assert.deepEqual(
    spans.map((span) => [span.occurrence.key, span.first, span.last]),
    [["trip", "2027-01-20", "2027-01-23"]],
  );
});

test("timed events do not become all-day agenda spans", () => {
  const occurrence = timed("overnight", "2027-01-20T22:00:00Z", "2027-01-21T02:00:00Z");
  const byDay = occurrencesByDay([occurrence], ["2027-01-20", "2027-01-21"], "UTC");
  assert.deepEqual(joinAgendaSpans([occurrence], "UTC"), []);
  assert.equal(byDay.get("2027-01-20")?.timed[0]?.startMinute, 22 * 60);
  assert.equal(byDay.get("2027-01-20")?.timed[0]?.endMinute, 24 * 60);
  assert.equal(byDay.get("2027-01-21")?.timed[0]?.startMinute, 0);
  assert.equal(byDay.get("2027-01-21")?.timed[0]?.endMinute, 2 * 60);
});

test("back-to-back daily dates of one series fold into one span", () => {
  const series = { seriesId: "sit", title: "House sitting" };
  const spans = joinAgendaSpans(
    [
      allDay("sit@3", "2027-01-22", "2027-01-23", series),
      allDay("sit@1", "2027-01-20", "2027-01-21", series),
      allDay("sit@2", "2027-01-21", "2027-01-22", series),
      allDay("sit@5", "2027-01-25", "2027-01-26", series),
    ],
    "UTC",
  );
  assert.deepEqual(
    spans.map((span) => [span.occurrence.key, span.first, span.last]),
    [
      ["sit@1", "2027-01-20", "2027-01-22"],
      ["sit@5", "2027-01-25", "2027-01-25"],
    ],
  );
});

test("weekly dates and other titles stay separate", () => {
  const spans = joinAgendaSpans(
    [
      allDay("a@1", "2027-01-20", "2027-01-21", { seriesId: "a", title: "Therapy" }),
      allDay("a@2", "2027-01-27", "2027-01-28", { seriesId: "a", title: "Therapy" }),
      allDay("b@1", "2027-01-21", "2027-01-22", { seriesId: "b", title: "Standup" }),
    ],
    "UTC",
  );
  assert.equal(spans.length, 3);
});

test("tasks are bucketed by due date inside the range", () => {
  const byDay = agendaTasksByDay(
    [
      task("in", "2027-01-21"),
      task("before", "2027-01-01"),
      task("after", "2027-03-01"),
      task("none", null),
    ],
    "2027-01-20",
    "2027-02-01",
    "2026-12-07",
    new Map(),
  );
  assert.deepEqual([...byDay.keys()], ["2027-01-21"]);
  assert.deepEqual(byDay.get("2027-01-21"), [{ row: task("in", "2027-01-21"), overdue: false }]);
});

test("open overdue tasks lead today when today is in range", () => {
  const byDay = agendaTasksByDay(
    [
      task("today", "2026-12-07"),
      task("late", "2026-12-03"),
      task("later-late", "2026-12-05"),
      task("late-done-in-range", "2026-12-06", true),
      task("late-done", "2026-12-01", true),
    ],
    "2026-12-06",
    "2027-01-31",
    "2026-12-07",
    new Map(),
  );
  assert.deepEqual(byDay.get("2026-12-06"), [
    { row: task("late-done-in-range", "2026-12-06", true), overdue: false },
  ]);
  assert.deepEqual(
    byDay.get("2026-12-07")?.map((entry) => [entry.row.id, entry.overdue]),
    [
      ["late", true],
      ["later-late", true],
      ["today", false],
    ],
  );
});

test("an undone pending task stays with today's overdue tasks", () => {
  const row = task("late", "2026-12-03", true);
  const byDay = agendaTasksByDay(
    [row],
    "2026-12-06",
    "2027-01-31",
    "2026-12-07",
    new Map([[row.id, false]]),
  );
  assert.deepEqual(byDay.get("2026-12-07"), [{ row, overdue: true }]);
  assert.equal(byDay.has("2026-12-03"), false);
});

test("a full range keeps every task on its own due date", () => {
  const rows = [
    { id: "late", dueDate: "2026-12-01", done: false },
    { id: "next", dueDate: "2026-12-09", done: true },
    { id: "out", dueDate: "2027-01-01", done: false },
    { id: "undated", dueDate: null, done: false },
  ] as unknown as TaskRow[];
  const byDay = tasksDueByDay(rows, "2026-12-01", "2027-01-01");
  assert.deepEqual(
    [...byDay].map(([day, tasks]) => [day, tasks.map((task) => task.id)]),
    [
      ["2026-12-01", ["late"]],
      ["2026-12-09", ["next"]],
    ],
  );
});
