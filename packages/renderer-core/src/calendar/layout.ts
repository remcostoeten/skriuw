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

function minuteOf(utc: number, zone: string): { day: string; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(utc));
  function part(type: string): string {
    return parts.find((item) => item.type === type)?.value ?? "00";
  }
  return {
    day: `${part("year")}-${part("month")}-${part("day")}`,
    minute: Number(part("hour")) * 60 + Number(part("minute")),
  };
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

/**
 * @name formatClock
 * @description A minute of the day as a 24-hour clock.
 * @example formatClock(545)
 */
export function formatClock(minute: number): string {
  const hours = Math.floor(minute / 60);
  return `${String(hours).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}
