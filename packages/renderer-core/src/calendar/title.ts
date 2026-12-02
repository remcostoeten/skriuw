import {
  parseDateKey,
  shiftDay,
  weekStart,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";

export type CalendarTitle = { main: string; detail: string };

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const WEEKDAY_DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long" });

/**
 * @name isoWeekNumber
 * @description The ISO 8601 week number of a date: weeks start on Monday and
 * week 1 holds the year's first Thursday.
 * @example isoWeekNumber("2026-11-30") // 49
 */
export function isoWeekNumber(key: DateKey): number {
  const date = parseDateKey(key);
  const thursday = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 3 - ((date.getDay() + 6) % 7),
  );
  const firstThursday = new Date(thursday.getFullYear(), 0, 4);
  const dayMs = 24 * 60 * 60 * 1000;
  const days = Math.round((thursday.getTime() - firstThursday.getTime()) / dayMs);
  return 1 + Math.round((days - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
}

function weekRange(start: DateKey): string {
  const end = shiftDay(start, 6);
  const first = parseDateKey(start);
  const last = parseDateKey(end);
  if (first.getMonth() === last.getMonth()) {
    return `${first.getDate()} – ${DAY_MONTH.format(last)}`;
  }
  return `${DAY_MONTH.format(first)} – ${DAY_MONTH.format(last)}`;
}

function weekdayDayMonth(key: DateKey): string {
  return WEEKDAY_DAY_MONTH.format(parseDateKey(key)).replace(",", "");
}

/**
 * @name calendarTitle
 * @description The toolbar title of a calendar view, with its lighter second part.
 * @example calendarTitle("week", "2026-11-30") // { main: "30 Nov – 6 Dec", detail: "Week 49" }
 */
export function calendarTitle(view: CalendarViewName, date: DateKey): CalendarTitle {
  const parsed = parseDateKey(date);
  switch (view) {
    case "week": {
      const start = weekStart(date);
      return { main: weekRange(start), detail: `Week ${isoWeekNumber(start)}` };
    }
    case "month":
      return { main: MONTH.format(parsed), detail: `${parsed.getFullYear()}` };
    case "day":
      return { main: weekdayDayMonth(date), detail: `${parsed.getFullYear()}` };
    case "agenda":
      return { main: "Agenda", detail: `from ${weekdayDayMonth(date)}` };
  }
}

/**
 * @name calendarStepUnit
 * @description The unit a step moves in a view, for the previous and next button names.
 * @example calendarStepUnit("agenda") // "week"
 */
export function calendarStepUnit(view: CalendarViewName): "day" | "week" | "month" {
  if (view === "day") return "day";
  if (view === "month") return "month";
  return "week";
}
