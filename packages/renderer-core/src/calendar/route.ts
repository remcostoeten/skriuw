import {
  isDateKey,
  shiftDay,
  shiftMonthKeepingDay,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";

export const CALENDAR_VIEWS = ["day", "week", "month", "agenda"] as const;

export type CalendarViewName = (typeof CALENDAR_VIEWS)[number];

export type CalendarLocation = {
  view: CalendarViewName;
  date: DateKey;
  event: string | null;
};

const CALENDAR_PREFIX = "#/calendar";
const JOURNAL_PATTERN = /^#\/journal(?:\/([^/?]*))?\/?$/;

/**
 * @name isCalendarView
 * @description True when `value` names one of the four calendar views.
 * @example isCalendarView("week") // true
 */
export function isCalendarView(value: string): value is CalendarViewName {
  return (CALENDAR_VIEWS as readonly string[]).includes(value);
}

/**
 * @name calendarHash
 * @description The hash of a calendar view on a date, with an optional open event.
 * @example calendarHash("week", "2026-11-30", "a b") // "#/calendar/week/2026-11-30?e=a%20b"
 */
export function calendarHash(view: CalendarViewName, date: DateKey, event?: string): string {
  const base = `${CALENDAR_PREFIX}/${view}/${date}`;
  return event ? `${base}?e=${encodeURIComponent(event)}` : base;
}

function safeEvent(query: string): string | null {
  const raw = query
    .split("&")
    .find((part) => part.startsWith("e="))
    ?.slice(2);
  if (!raw) {
    return null;
  }
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return null;
  }
}

/**
 * @name parseCalendarHash
 * @description Reads a `#/calendar/...` hash. An unknown view or date falls back
 * to the last view or today; a hash outside the calendar returns null.
 * @example parseCalendarHash("#/calendar/banana", "2026-11-30", "week") // { view: "week", date: "2026-11-30", event: null }
 */
export function parseCalendarHash(
  hash: string,
  today: DateKey,
  lastView: CalendarViewName,
): CalendarLocation | null {
  if (
    hash !== CALENDAR_PREFIX &&
    !hash.startsWith(`${CALENDAR_PREFIX}/`) &&
    !hash.startsWith(`${CALENDAR_PREFIX}?`)
  ) {
    return null;
  }
  const [path = "", query = ""] = hash.slice(CALENDAR_PREFIX.length).split("?", 2);
  const [viewPart = "", datePart = ""] = path.split("/").filter(Boolean);
  const view = isCalendarView(viewPart) ? viewPart : lastView;
  const date = isCalendarView(viewPart) && isDateKey(datePart) ? datePart : today;
  return { view, date, event: safeEvent(query) };
}

function journalDate(hash: string): DateKey | null | undefined {
  const match = JOURNAL_PATTERN.exec(hash);
  if (!match) {
    return undefined;
  }
  const raw = match[1];
  if (raw === undefined || raw === "") {
    return null;
  }
  try {
    const decoded = decodeURIComponent(raw);
    return isDateKey(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * @name canonicalCalendarHash
 * @description The hash a journal or calendar hash should be replaced with for
 * the current preview setting, or null when it is already canonical or belongs
 * to another route. The calendar's day view stands in for the journal page, so
 * while the journal shows Stream or Month (`journalOverview`) a dated journal
 * hash keeps the journal route. A bare `#/journal` always opens the calendar.
 * @example canonicalCalendarHash("#/journal/2026-11-30", true, "2026-12-01", "week") // "#/calendar/day/2026-11-30"
 */
export function canonicalCalendarHash(
  hash: string,
  preview: boolean,
  today: DateKey,
  lastView: CalendarViewName,
  journalOverview = false,
): string | null {
  const location = parseCalendarHash(hash, today, lastView);
  if (location !== null) {
    if (!preview) {
      const [path = ""] = hash.slice(CALENDAR_PREFIX.length).split("?", 1);
      const [viewPart = "", datePart = ""] = path.split("/").filter(Boolean);
      const keeps = viewPart === "day" && isDateKey(datePart);
      return keeps ? `#/journal/${datePart}` : "#/journal";
    }
    const canonical = calendarHash(location.view, location.date, location.event ?? undefined);
    return canonical === hash ? null : canonical;
  }
  if (!preview) {
    return null;
  }
  const journal = journalDate(hash);
  if (journal === undefined || (journal !== null && journalOverview)) {
    return null;
  }
  return calendarHash("day", journal ?? today);
}

/**
 * @name stepCalendarDate
 * @description The date one step away in a view: a day in day view, seven days
 * in week and agenda view, a month in month view with the day clamped.
 * @example stepCalendarDate("month", "2026-01-31", 1) // "2026-02-28"
 */
export function stepCalendarDate(
  view: CalendarViewName,
  date: DateKey,
  direction: 1 | -1,
): DateKey {
  if (view === "day") {
    return shiftDay(date, direction);
  }
  if (view === "month") {
    return shiftMonthKeepingDay(date, direction);
  }
  return shiftDay(date, 7 * direction);
}
