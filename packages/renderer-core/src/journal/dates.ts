/**
 * Dependency-free calendar math for the journal. Every key is a local-time
 * `YYYY-MM-DD` string so entries stay on the day the user wrote them,
 * independent of time zone.
 */

export type DateKey = string;

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True when `value` is a `YYYY-MM-DD` key naming a real calendar day. */
export function isDateKey(value: string): boolean {
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const [, year, month, day] = match;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day));
  return (
    parsed.getFullYear() === Number(year) &&
    parsed.getMonth() === Number(month) - 1 &&
    parsed.getDate() === Number(day)
  );
}

/** The local-time `DateKey` for `date`. */
export function dateKeyOf(date: Date): DateKey {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${`${date.getFullYear()}`.padStart(4, "0")}-${month}-${day}`;
}

/** The `DateKey` for today on this device's clock. */
export function todayKey(): DateKey {
  return dateKeyOf(new Date());
}

/** Local midnight on `key`'s day; an `Invalid Date` for a malformed key. */
export function parseDateKey(key: DateKey): Date {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) {
    return new Date(NaN);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** The key `offset` days after `key` (negative moves back), crossing months and years. */
export function shiftDay(key: DateKey, offset: number): DateKey {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + offset);
  return dateKeyOf(date);
}

/** Whole days from `from` to `to`, negative when `to` is earlier, unaffected by clock changes. */
export function dayDistance(from: DateKey, to: DateKey): number {
  const dayMs = 24 * 60 * 60 * 1000;
  return Math.round((parseDateKey(to).getTime() - parseDateKey(from).getTime()) / dayMs);
}

export type MonthKey = { year: number; month: number };

/** The month that contains `key`. */
export function monthOfKey(key: DateKey): MonthKey {
  const date = parseDateKey(key);
  return { year: date.getFullYear(), month: date.getMonth() };
}

/** The month `offset` months after `current`. */
export function shiftMonth(current: MonthKey, offset: number): MonthKey {
  const shifted = new Date(current.year, current.month + offset, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

/** True when both keys name the same year and month. */
export function sameMonth(left: MonthKey, right: MonthKey): boolean {
  return left.year === right.year && left.month === right.month;
}

/** The `YYYY-MM` prefix every `DateKey` in `month` starts with. */
export function monthPrefix(month: MonthKey): string {
  return `${month.year}-${`${month.month + 1}`.padStart(2, "0")}`;
}

export type CalendarDay = {
  key: DateKey;
  dayOfMonth: number;
  inMonth: boolean;
};

/**
 * The Monday-first grid of whole weeks covering `month`, matching the
 * original journal calendar layout.
 */
export function monthGrid(month: MonthKey): CalendarDay[] {
  const first = new Date(month.year, month.month, 1);
  const leading = (first.getDay() + 6) % 7;
  const start = new Date(month.year, month.month, 1 - leading);
  const daysInMonth = new Date(month.year, month.month + 1, 0).getDate();
  const total = Math.ceil((leading + daysInMonth) / 7) * 7;
  const days: CalendarDay[] = [];
  for (let offset = 0; offset < total; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    days.push({
      key: dateKeyOf(date),
      dayOfMonth: date.getDate(),
      inMonth: date.getMonth() === month.month && date.getFullYear() === month.year,
    });
  }
  return days;
}

/** Monday-first two-letter weekday column labels for the month grid. */
export const WEEKDAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

/**
 * The same day-of-month `offset` months away, clamped to the last day when the
 * target month is shorter — so stepping from January 31 lands on February 28
 * rather than overflowing into March.
 */
export function shiftMonthKeepingDay(key: DateKey, offset: number): DateKey {
  const date = parseDateKey(key);
  const target = new Date(date.getFullYear(), date.getMonth() + offset, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), lastDay));
  return dateKeyOf(target);
}

/** The same month and day `offset` years away, clamping February 29. */
export function shiftYearKeepingDay(key: DateKey, offset: number): DateKey {
  return shiftMonthKeepingDay(key, offset * 12);
}

/** The Monday starting the week that contains `key`, matching the calendar grid. */
export function weekStart(key: DateKey): DateKey {
  return shiftDay(key, -mondayFirstWeekday(key));
}

/** Monday-first weekday index of `key`, 0 for Monday through 6 for Sunday. */
export function mondayFirstWeekday(key: DateKey): number {
  return (parseDateKey(key).getDay() + 6) % 7;
}

/**
 * Where a keypress moves the roving focus inside the month grid, following the
 * ARIA grid pattern: arrows step a day or a week, Home/End jump to the ends of
 * the focused week, PageUp/PageDown step a month. Null means the key is not a
 * grid movement and belongs to whatever else claims it.
 */
export function calendarKeyMove(key: DateKey, pressed: string): DateKey | null {
  switch (pressed) {
    case "ArrowLeft":
      return shiftDay(key, -1);
    case "ArrowRight":
      return shiftDay(key, 1);
    case "ArrowUp":
      return shiftDay(key, -7);
    case "ArrowDown":
      return shiftDay(key, 7);
    case "Home":
      return shiftDay(key, -mondayFirstWeekday(key));
    case "End":
      return shiftDay(key, 6 - mondayFirstWeekday(key));
    case "PageUp":
      return shiftMonthKeepingDay(key, -1);
    case "PageDown":
      return shiftMonthKeepingDay(key, 1);
    default:
      return null;
  }
}

function localized(options: Intl.DateTimeFormatOptions): (locale: string) => Intl.DateTimeFormat {
  const built = new Map<string, Intl.DateTimeFormat>();
  return function formatter(locale) {
    const existing = built.get(locale);
    if (existing) return existing;
    const created = new Intl.DateTimeFormat(locale, options);
    built.set(locale, created);
    return created;
  };
}

const MONTH_TITLE = localized({ month: "long", year: "numeric" });
const LONG_DATE = localized({ weekday: "long", month: "long", day: "numeric", year: "numeric" });
const SHORT_DATE = localized({ day: "2-digit", month: "2-digit", year: "numeric" });
const LIST_DATE = localized({
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const WEEKDAY = localized({ weekday: "long" });

/** Month heading, e.g. "September 2026". */
export function formatMonthTitle(month: MonthKey, locale = "en"): string {
  return MONTH_TITLE(locale).format(new Date(month.year, month.month, 1));
}

/** Full date, e.g. "Wednesday, September 23, 2026". */
export function formatLongDate(key: DateKey, locale = "en"): string {
  return LONG_DATE(locale).format(parseDateKey(key));
}

/** Numeric date separated by spaces, e.g. "09 23 2026". */
export function formatShortDate(key: DateKey, locale = "en"): string {
  return SHORT_DATE(locale).format(parseDateKey(key)).replaceAll("/", " ");
}

/** Compact list date with the weekday, e.g. "Wed 09 23 2026". */
export function formatListDate(key: DateKey, locale = "en"): string {
  return LIST_DATE(locale).format(parseDateKey(key)).replace(",", "").replaceAll("/", " ");
}

export type DayHeadingLabels = { today: string; yesterday: string; tomorrow: string };

const ENGLISH_DAY_HEADINGS: DayHeadingLabels = {
  today: "Today",
  yesterday: "Yesterday",
  tomorrow: "Tomorrow",
};

/** "Today", "Yesterday", "Tomorrow", or the weekday name, like the original. */
export function formatDayHeading(
  key: DateKey,
  today: DateKey = todayKey(),
  labels: DayHeadingLabels = ENGLISH_DAY_HEADINGS,
  locale = "en",
): string {
  const offset = dayDistance(today, key);
  if (offset === 0) {
    return labels.today;
  }
  if (offset === -1) {
    return labels.yesterday;
  }
  if (offset === 1) {
    return labels.tomorrow;
  }
  return WEEKDAY(locale).format(parseDateKey(key));
}
