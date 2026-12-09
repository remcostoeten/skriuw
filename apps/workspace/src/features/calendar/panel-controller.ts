import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";

export type NewEventRequest = {
  day: string;
  endDay?: string;
  hour?: number | null;
  startMinute?: number | null;
  endMinute?: number | null;
  allDay?: boolean;
  calendarId?: string;
  repeatDays?: number;
};

export type PanelTarget =
  | ({ kind: "new" } & NewEventRequest)
  | { kind: "occurrence"; occurrence: EventOccurrence };

type Listener = (target: PanelTarget) => void;

const listeners = new Set<Listener>();

/**
 * @name requestCalendarPanel
 * @description Opens the calendar event panel from outside CalendarView (for
 * example, from the calendar sidebar context menus) without broad React context.
 * @example requestCalendarPanel({ kind: "new", day: "2026-12-02", hour: 9 })
 */
export function requestCalendarPanel(target: PanelTarget): void {
  for (const listener of listeners) {
    listener(target);
  }
}

export function subscribeCalendarPanel(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function panelTargetKey(target: PanelTarget): string {
  if (target.kind === "occurrence") return target.occurrence.key;
  return [
    "new",
    target.day,
    target.endDay ?? "",
    target.allDay ? "all" : "timed",
    target.startMinute ?? target.hour ?? "",
    target.endMinute ?? "",
    target.calendarId ?? "",
  ].join("-");
}
