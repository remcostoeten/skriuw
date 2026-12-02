import { selectJournalDays } from "@skriuw/renderer-core/journal/days";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { isNoteSealed } from "@/features/lock/lock";

export type JournalDayState = "unwritten" | "sealed" | "open";

/**
 * @name journalDayState
 * @description What a journal day can show: no note yet, a note whose body is
 * withheld, or an editable note. Reads the store and creates nothing.
 *
 * @example
 * if (journalDayState(state, dateKey) === "sealed") showUnlockPane();
 */
export function journalDayState(state: RendererState, dateKey: DateKey): JournalDayState {
  const day = selectJournalDays(state).get(dateKey);
  if (day === undefined) return "unwritten";
  return isNoteSealed(state, day.primaryId) ? "sealed" : "open";
}
