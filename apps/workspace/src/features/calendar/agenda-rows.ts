import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { TaskRow } from "@skriuw/renderer-core/tasks/rows";

export type AgendaSpan = { occurrence: EventOccurrence; first: DateKey; last: DateKey };

export type AgendaTask = { row: TaskRow; overdue: boolean };

/**
 * @name agendaDayCount
 * @description Counts the days from `first` to `last`, both included.
 * @example agendaDayCount("2027-01-20", "2027-01-22") // 3
 */
export function agendaDayCount(first: DateKey, last: DateKey): number {
  return (
    Math.round((Date.parse(`${last}T12:00:00Z`) - Date.parse(`${first}T12:00:00Z`)) / 86_400_000) +
    1
  );
}

/**
 * @name joinAgendaSpans
 * @description Gives every all-day occurrence its first and last day, and folds
 * dates of one series with the same title on back-to-back days into one span.
 * @example joinAgendaSpans(occurrences, "Europe/Amsterdam")
 */
export function joinAgendaSpans(
  occurrences: readonly EventOccurrence[],
  zone: string,
): AgendaSpan[] {
  const sorted = occurrences
    .filter((occurrence) => occurrence.start.kind === "date" && occurrence.end.kind === "date")
    .map((occurrence) => {
      const [first, last] = occurrenceDays(occurrence, zone);
      return { occurrence, first, last };
    })
    .sort((left, right) => left.first.localeCompare(right.first));
  const open = new Map<string, AgendaSpan>();
  const spans: AgendaSpan[] = [];
  for (const entry of sorted) {
    const runKey = `${entry.occurrence.seriesId ?? entry.occurrence.eventId}|${entry.occurrence.title}`;
    const previous = open.get(runKey);
    if (previous && entry.first === shiftDay(previous.last, 1)) {
      if (entry.last > previous.last) previous.last = entry.last;
      continue;
    }
    const span = { ...entry };
    spans.push(span);
    open.set(runKey, span);
  }
  return spans;
}

/**
 * @name agendaTasksByDay
 * @description Buckets tasks due from `from` up to `to` (exclusive) by due
 * date. When today is in that range, open tasks due before today are listed
 * first under today and marked overdue.
 * @example agendaTasksByDay(rows, "2026-12-06", "2027-01-31", "2026-12-07", pending)
 */
export function agendaTasksByDay(
  rows: readonly TaskRow[],
  from: DateKey,
  to: DateKey,
  today: DateKey,
  pending: ReadonlyMap<string, boolean>,
): Map<DateKey, AgendaTask[]> {
  const showsToday = today >= from && today < to;
  const overdue: AgendaTask[] = [];
  const result = new Map<DateKey, AgendaTask[]>();
  for (const row of rows) {
    if (row.dueDate === null) continue;
    const done = row.done && pending.get(row.id) !== false;
    if (showsToday && row.dueDate < today && !done) {
      overdue.push({ row, overdue: true });
      continue;
    }
    if (row.dueDate < from || row.dueDate >= to) continue;
    const bucket = result.get(row.dueDate);
    if (bucket) bucket.push({ row, overdue: false });
    else result.set(row.dueDate, [{ row, overdue: false }]);
  }
  if (overdue.length > 0) {
    overdue.sort((left, right) => (left.row.dueDate ?? "").localeCompare(right.row.dueDate ?? ""));
    result.set(today, [...overdue, ...(result.get(today) ?? [])]);
  }
  return result;
}

/**
 * @name tasksDueByDay
 * @description Buckets tasks due from `from` up to `to` (exclusive), each on
 * its own due date, for views that show every day of the range.
 * @example tasksDueByDay(rows, "2026-11-30", "2027-01-04")
 */
export function tasksDueByDay(
  rows: readonly TaskRow[],
  from: DateKey,
  to: DateKey,
): Map<DateKey, TaskRow[]> {
  const result = new Map<DateKey, TaskRow[]>();
  for (const row of rows) {
    if (row.dueDate === null || row.dueDate < from || row.dueDate >= to) continue;
    const bucket = result.get(row.dueDate);
    if (bucket) bucket.push(row);
    else result.set(row.dueDate, [row]);
  }
  return result;
}
