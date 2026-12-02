import type { EventOccurrence } from "../contracts/workspace";
import { occurrenceDays } from "./ranges";

export type PlacedOccurrence = {
  occurrence: EventOccurrence;
  startMinute: number;
  endMinute: number;
  column: number;
  columns: number;
};

export type DayOccurrences = {
  allDay: EventOccurrence[];
  timed: PlacedOccurrence[];
};

const wallFormatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    wallFormatters.set(zone, formatter);
  }
  return formatter;
}

function minuteOf(utc: number, zone: string): { day: string; minute: number } {
  const parts = wallFormatter(zone).formatToParts(new Date(utc));
  let year = "0000";
  let month = "01";
  let day = "01";
  let hour = 0;
  let minute = 0;
  for (const item of parts) {
    switch (item.type) {
      case "year":
        year = item.value;
        break;
      case "month":
        month = item.value;
        break;
      case "day":
        day = item.value;
        break;
      case "hour":
        hour = Number(item.value);
        break;
      case "minute":
        minute = Number(item.value);
        break;
    }
  }
  return { day: `${year}-${month}-${day}`, minute: hour * 60 + minute };
}

/**
 * @name placeColumns
 * @description Gives overlapping items side-by-side columns. Items that touch
 * a group share its column count, so widths line up.
 * @example placeColumns([{ startMinute: 540, endMinute: 600 }])
 */
export function placeColumns<T extends { startMinute: number; endMinute: number }>(
  items: readonly T[],
): (T & { column: number; columns: number })[] {
  const sorted = [...items].sort(
    (left, right) => left.startMinute - right.startMinute || right.endMinute - left.endMinute,
  );
  const placed: (T & { column: number; columns: number })[] = [];
  let group: (T & { column: number; columns: number })[] = [];
  let groupEnd = -1;
  const ends: number[] = [];
  function closeGroup(): void {
    const columns = Math.max(1, ...group.map((item) => item.column + 1));
    for (const item of group) item.columns = columns;
    group = [];
    ends.length = 0;
  }
  for (const item of sorted) {
    if (item.startMinute >= groupEnd) closeGroup();
    let column = ends.findIndex((end) => end <= item.startMinute);
    if (column === -1) column = ends.length;
    ends[column] = Math.max(item.endMinute, item.startMinute + 15);
    const entry = { ...item, column, columns: 1 };
    group.push(entry);
    placed.push(entry);
    groupEnd = Math.max(groupEnd, item.endMinute, item.startMinute + 15);
  }
  closeGroup();
  return placed;
}

/**
 * @name occurrencesOfDay
 * @description Splits a day's occurrences into all-day ones and timed ones
 * with minutes and columns on that day. A timed event that spans midnight
 * shows on both days, cut at the day's edges.
 * @example occurrencesOfDay(occurrences, "2026-12-02", "Europe/Amsterdam")
 */
export function occurrencesOfDay(
  occurrences: readonly EventOccurrence[],
  day: string,
  zone: string,
): DayOccurrences {
  const allDay: EventOccurrence[] = [];
  const timed: Omit<PlacedOccurrence, "column" | "columns">[] = [];
  for (const occurrence of occurrences) {
    const [first, last] = occurrenceDays(occurrence, zone);
    if (day < first || day > last) continue;
    if (occurrence.start.kind === "date") {
      allDay.push(occurrence);
      continue;
    }
    const start = minuteOf(occurrence.startUtc, zone);
    const end = minuteOf(occurrence.endUtc, zone);
    const startMinute = start.day < day ? 0 : start.minute;
    const endMinute = end.day > day ? 1440 : end.minute;
    timed.push({ occurrence, startMinute, endMinute: Math.max(endMinute, startMinute) });
  }
  return { allDay, timed: placeColumns(timed) };
}

const EMPTY_DAY: DayOccurrences = { allDay: [], timed: [] };

/**
 * @name occurrencesByDay
 * @description Buckets occurrences across a sorted list of days in a single
 * pass over `occurrences`, avoiding repeated timezone formatting per day.
 * @example occurrencesByDay(occurrences, ["2026-12-01", "2026-12-02"], "UTC")
 */
export function occurrencesByDay(
  occurrences: readonly EventOccurrence[],
  days: readonly string[],
  zone: string,
): Map<string, DayOccurrences> {
  const result = new Map<string, DayOccurrences>();
  if (days.length === 0) return result;
  const minDay = days[0]!;
  const maxDay = days[days.length - 1]!;
  const buckets = new Map<
    string,
    { allDay: EventOccurrence[]; timed: Omit<PlacedOccurrence, "column" | "columns">[] }
  >();
  for (const occurrence of occurrences) {
    const [first, last] = occurrenceDays(occurrence, zone);
    if (last < minDay || first > maxDay) continue;
    const isAllDay = occurrence.start.kind === "date";
    const start = isAllDay ? null : minuteOf(occurrence.startUtc, zone);
    const end = isAllDay ? null : minuteOf(occurrence.endUtc, zone);
    for (const day of days) {
      if (day < first) continue;
      if (day > last) break;
      let bucket = buckets.get(day);
      if (!bucket) {
        bucket = { allDay: [], timed: [] };
        buckets.set(day, bucket);
      }
      if (isAllDay || start === null || end === null) {
        bucket.allDay.push(occurrence);
      } else {
        const startMinute = start.day < day ? 0 : start.minute;
        const endMinute = end.day > day ? 1440 : end.minute;
        bucket.timed.push({
          occurrence,
          startMinute,
          endMinute: Math.max(endMinute, startMinute),
        });
      }
    }
  }
  for (const day of days) {
    const bucket = buckets.get(day);
    result.set(
      day,
      bucket ? { allDay: bucket.allDay, timed: placeColumns(bucket.timed) } : EMPTY_DAY,
    );
  }
  return result;
}

/**
 * @name snapMinute
 * @description Rounds a minute of the day to the nearest `step` minutes and
 * clamps it into `[0, 1440]`.
 * @example snapMinute(547, 15)
 */
export function snapMinute(minute: number, step = 15): number {
  const snapped = Math.round(minute / step) * step;
  return Math.max(0, Math.min(1440, snapped));
}

/**
 * @name formatClock
 * @description A minute of the day as a 24-hour clock.
 * @example formatClock(545)
 */
export function formatClock(minute: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  const hours = Math.floor(clamped / 60);
  return `${String(hours).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}
