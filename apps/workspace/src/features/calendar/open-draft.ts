import { calendarHash } from "@skriuw/renderer-core/calendar/route";
import { todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { currentCalendarLocation } from "./navigation";
import { requestCalendarPanel } from "./panel-controller";

type EventSeed = {
  title: string;
  day: DateKey | null;
  startMinute: number | null;
  endMinute: number | null;
  calendarName: string | null;
};

/**
 * @name openEventDraft
 * @description Shows the calendar with the event panel filled in for review.
 * Nothing is written until the writer saves.
 *
 * @example
 * openEventDraft(store, { title: "Lunch", day: "2026-12-29", startMinute: 750, endMinute: null, calendarName: null });
 */
export function openEventDraft(store: RendererStore, seed: EventSeed): void {
  const day = seed.day ?? todayKey();
  requestCalendarPanel({
    kind: "new",
    day,
    title: seed.title,
    undated: seed.day === null,
    calendarName: seed.calendarName ?? undefined,
    allDay: seed.startMinute === null,
    hour: null,
    startMinute: seed.startMinute,
    endMinute: seed.endMinute,
  });
  window.location.hash = calendarHash(currentCalendarLocation(store).view, day);
}
