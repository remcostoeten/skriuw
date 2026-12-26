import type { DateKey } from "@skriuw/renderer-core/journal/dates";

export type AiEventDraft = {
  title: string;
  day: DateKey | null;
  startMinute: number | null;
  endMinute: number | null;
  calendarName: string | null;
};

type Opener = (draft: AiEventDraft) => void;

let opener: Opener | null = null;

/**
 * @name setCalendarDraftOpener
 * @description Registers how a proposed event reaches the calendar's event
 * panel. The app wires it, so AI never imports the calendar.
 *
 * @example
 * useEffect(() => setCalendarDraftOpener((draft) => openEventDraft(store, draft)), [store]);
 */
export function setCalendarDraftOpener(next: Opener): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = null;
  };
}

/**
 * @name openCalendarDraft
 * @description Opens a proposed event for review. False when no calendar is
 * registered to show it.
 *
 * @example
 * openCalendarDraft(draft);
 */
export function openCalendarDraft(draft: AiEventDraft): boolean {
  if (opener === null) return false;
  opener(draft);
  return true;
}
