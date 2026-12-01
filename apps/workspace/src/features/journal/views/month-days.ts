import {
  monthGrid,
  monthOfKey,
  sameMonth,
  shiftDay,
  weekStart,
  type CalendarDay,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";

const BOARD_WEEKS = 5;

/**
 * @name boardDays
 * @description The days on the month board. Past and future months show their
 * own weeks. The current month ends with this week and is filled up to five
 * weeks from the month before, so the first of a month is never an empty board.
 *
 * @example
 * boardDays({ year: 2026, month: 11 }, "2026-12-01").length; // 35
 */
export function boardDays(month: MonthKey, today: DateKey): CalendarDay[] {
  const days = monthGrid(month);
  const first = days[0];
  if (first === undefined || !sameMonth(month, monthOfKey(today))) return days;
  const lastDay = shiftDay(weekStart(today), 6);
  const current = days.filter(({ key }) => key <= lastDay);
  const missing = Math.max(0, BOARD_WEEKS * 7 - current.length);
  const earlier = Array.from({ length: missing }, (_, index) => {
    const key = shiftDay(first.key, index - missing);
    return { key, dayOfMonth: Number(key.slice(8)), inMonth: false };
  });
  return [...earlier, ...current];
}

/**
 * @name monthShowing
 * @description The month to show so a day is on the board, keeping the current
 * one when the day is already visible.
 *
 * @example
 * setMonth((month) => monthShowing(month, selected, today));
 */
export function monthShowing(current: MonthKey, key: DateKey, today: DateKey): MonthKey {
  return boardDays(current, today).some((day) => day.key === key) ? current : monthOfKey(key);
}
