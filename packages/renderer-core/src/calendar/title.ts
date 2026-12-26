import {
  parseDateKey,
  shiftDay,
  weekStart,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";

export type CalendarTitle = { main: string; detail: string };

export type CalendarTitleWording = {
  locale: string;
  week: (week: number) => string;
  agenda: string;
  from: (date: string) => string;
};

const ENGLISH_TITLE_WORDING: CalendarTitleWording = {
  locale: "en-GB",
  week: (week) => `Week ${week}`,
  agenda: "Agenda",
  from: (date) => `from ${date}`,
};

type TitleFormatters = Record<"dayMonth" | "weekdayDayMonth" | "month", Intl.DateTimeFormat>;

const titleFormatters = new Map<string, TitleFormatters>();

function formattersFor(locale: string): TitleFormatters {
  const existing = titleFormatters.get(locale);
  if (existing) return existing;
  const created = {
    dayMonth: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }),
    weekdayDayMonth: new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }),
    month: new Intl.DateTimeFormat(locale, { month: "long" }),
  };
  titleFormatters.set(locale, created);
  return created;
}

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

function weekRange(start: DateKey, { dayMonth }: TitleFormatters): string {
  const end = shiftDay(start, 6);
  const first = parseDateKey(start);
  const last = parseDateKey(end);
  if (first.getMonth() === last.getMonth()) {
    return `${first.getDate()} – ${dayMonth.format(last)}`;
  }
  return `${dayMonth.format(first)} – ${dayMonth.format(last)}`;
}

function weekdayDayMonth(key: DateKey, formatters: TitleFormatters): string {
  return formatters.weekdayDayMonth.format(parseDateKey(key)).replace(",", "");
}

/**
 * @name calendarTitle
 * @description The toolbar title of a calendar view, with its lighter second part.
 * @example calendarTitle("week", "2026-11-30") // { main: "30 Nov – 6 Dec", detail: "Week 49" }
 */
export function calendarTitle(
  view: CalendarViewName,
  date: DateKey,
  wording: CalendarTitleWording = ENGLISH_TITLE_WORDING,
): CalendarTitle {
  const parsed = parseDateKey(date);
  const formatters = formattersFor(wording.locale);
  switch (view) {
    case "week": {
      const start = weekStart(date);
      return { main: weekRange(start, formatters), detail: wording.week(isoWeekNumber(start)) };
    }
    case "month":
      return { main: formatters.month.format(parsed), detail: `${parsed.getFullYear()}` };
    case "day":
      return { main: weekdayDayMonth(date, formatters), detail: `${parsed.getFullYear()}` };
    case "agenda":
      return { main: wording.agenda, detail: wording.from(weekdayDayMonth(date, formatters)) };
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
