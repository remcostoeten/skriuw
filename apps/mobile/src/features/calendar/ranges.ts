import { useEffect, useSyncExternalStore } from "react";
import type { BridgePort } from "@skriuw/renderer-core/bridge/port";
import { createCalendarRanges, type CalendarRanges } from "@skriuw/renderer-core/calendar/ranges";
import type { CalendarRecord, EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";

const byBridge = new WeakMap<BridgePort, CalendarRanges>();
const all = new Set<CalendarRanges>();

export function deviceZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/**
 * @name calendarRangesOf
 * @description The month cache of one open workspace, made on first use.
 * @example calendarRangesOf(session.bridge).invalidate()
 */
export function calendarRangesOf(bridge: BridgePort): CalendarRanges {
  const known = byBridge.get(bridge);
  if (known) return known;
  const ranges = createCalendarRanges({
    read: (from, to, zone) => bridge.readCalendarRange(from, to, zone),
    zone: deviceZone,
    onError: (error) => console.warn("calendar range read failed", error),
  });
  byBridge.set(bridge, ranges);
  all.add(ranges);
  return ranges;
}

/**
 * @name invalidateCalendarRanges
 * @description Reads every loaded month of every open workspace again, after
 * a synced calendar change.
 * @example invalidateCalendarRanges()
 */
export function invalidateCalendarRanges(): void {
  for (const ranges of all) ranges.invalidate();
}

/**
 * @name useCalendarOccurrences
 * @description The occurrences that touch the days `from` to `to`
 * (exclusive), loaded after paint.
 * @example useCalendarOccurrences(session.bridge, "2026-12-02", "2026-12-03")
 */
export function useCalendarOccurrences(
  bridge: BridgePort,
  from: string,
  to: string,
): readonly EventOccurrence[] {
  const ranges = calendarRangesOf(bridge);
  useEffect(() => {
    ranges.ensure(from, to);
  }, [ranges, from, to]);
  return useSyncExternalStore(ranges.subscribe, () => ranges.occurrences(from, to));
}

export function useCalendars(bridge: BridgePort): readonly CalendarRecord[] {
  const ranges = calendarRangesOf(bridge);
  return useSyncExternalStore(ranges.subscribe, ranges.calendars);
}
