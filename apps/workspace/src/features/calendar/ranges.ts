import { useEffect, useSyncExternalStore } from "react";
import { createCalendarRanges } from "@skriuw/renderer-core/calendar/ranges";
import type { CalendarRecord, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { readCalendarRange } from "@/platform/runtime/commands";

export function deviceZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export const calendarRanges = createCalendarRanges({
  read: readCalendarRange,
  zone: deviceZone,
  onError: (error) => console.error("calendar range read failed", error),
});

/**
 * @name useCalendarOccurrences
 * @description The occurrences that touch the days `from` to `to`
 * (exclusive). Loads their months after paint and renders again when they
 * arrive or change.
 * @example const occurrences = useCalendarOccurrences("2026-12-01", "2026-12-08")
 */
export function useCalendarOccurrences(from: string, to: string): readonly EventOccurrence[] {
  useEffect(() => {
    calendarRanges.ensure(from, to);
  }, [from, to]);
  return useSyncExternalStore(calendarRanges.subscribe, () => calendarRanges.occurrences(from, to));
}

export function useRangeCalendars(): readonly CalendarRecord[] {
  return useSyncExternalStore(calendarRanges.subscribe, calendarRanges.calendars);
}
