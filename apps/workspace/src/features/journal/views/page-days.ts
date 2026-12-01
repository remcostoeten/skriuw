import { dayDistance, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";

/**
 * @name sevenDays
 * @description The seven day window the page strip shows. Windows are counted
 * back and forward from today, so picking a day inside one never moves it.
 *
 * @example
 * sevenDays("2026-12-01", "2026-12-01"); // November 25 to December 1
 */
export function sevenDays(selected: DateKey, today: DateKey): DateKey[] {
  const last = shiftDay(today, Math.ceil(dayDistance(today, selected) / 7) * 7);
  return Array.from({ length: 7 }, (_, index) => shiftDay(last, index - 6));
}
