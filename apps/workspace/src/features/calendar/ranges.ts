import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createCalendarRanges } from "@skriuw/renderer-core/calendar/ranges";
import type { CalendarRecord, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { readCalendarRange } from "@/platform/runtime/commands";
import { useHiddenCalendars, visibleOccurrences } from "./visibility";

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
 * (exclusive), without those of hidden calendars. Loads their months after
 * paint and renders again when they arrive or change. Reminders, mentions and
 * links read `calendarRanges`, which keeps the hidden ones.
 * @example const occurrences = useCalendarOccurrences(store, "2026-12-01", "2026-12-08")
 */
export function useCalendarOccurrences(
  store: RendererStore,
  from: string,
  to: string,
): readonly EventOccurrence[] {
  const hidden = useHiddenCalendars(store);
  useEffect(() => {
    calendarRanges.ensure(from, to);
  }, [from, to]);
  const occurrences = useSyncExternalStore(calendarRanges.subscribe, () =>
    calendarRanges.occurrences(from, to),
  );
  return useMemo(() => visibleOccurrences(occurrences, hidden), [occurrences, hidden]);
}

export function useRangeCalendars(): readonly CalendarRecord[] {
  return useSyncExternalStore(calendarRanges.subscribe, calendarRanges.calendars);
}
