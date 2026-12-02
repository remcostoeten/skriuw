import type { RendererState } from "../store/types";
import { JOURNAL_DATE_PROPERTY_ID, JOURNAL_ROOT_ID } from "./constants";
import { isDateKey, type DateKey } from "./dates";

export type JournalDay = {
  dateKey: DateKey;
  primaryId: string;
  extraIds: readonly string[];
};

const DAY_INPUTS = [
  "childrenByParent",
  "nodes",
  "propertiesByNoteId",
] as const satisfies readonly (keyof RendererState)[];

let indexed: { state: RendererState; days: ReadonlyMap<DateKey, JournalDay> } | null = null;

/**
 * @name journalEntryDateKey
 * @description The calendar day a note is the journal entry of, or null when
 * it carries no valid date property.
 *
 * @example
 * journalEntryDateKey(state, noteId); // "2026-12-01"
 */
export function journalEntryDateKey(state: RendererState, noteId: string): DateKey | null {
  const value = state.propertiesByNoteId
    .get(noteId)
    ?.find((property) => property.id === JOURNAL_DATE_PROPERTY_ID)?.value;
  return value?.type === "date" && isDateKey(value.value) ? value.value : null;
}

function isCreatedBefore(state: RendererState, left: string, right: string): boolean {
  const leftAt = state.sourceNodes.get(left)?.createdAt ?? 0;
  const rightAt = state.sourceNodes.get(right)?.createdAt ?? 0;
  return leftAt === rightAt ? left < right : leftAt < rightAt;
}

function indexDays(state: RendererState): ReadonlyMap<DateKey, JournalDay> {
  const idsByDate = new Map<DateKey, string[]>();
  for (const noteId of state.childrenByParent.get(JOURNAL_ROOT_ID) ?? []) {
    if (state.nodes.get(noteId)?.kind !== "note") continue;
    const dateKey = journalEntryDateKey(state, noteId);
    if (dateKey === null) continue;
    const ids = idsByDate.get(dateKey);
    if (ids) ids.push(noteId);
    else idsByDate.set(dateKey, [noteId]);
  }
  const days = new Map<DateKey, JournalDay>();
  for (const [dateKey, ids] of idsByDate) {
    ids.sort((left, right) => (isCreatedBefore(state, left, right) ? -1 : 1));
    const [primaryId, ...extraIds] = ids;
    if (primaryId !== undefined) days.set(dateKey, { dateKey, primaryId, extraIds });
  }
  return days;
}

/**
 * @name selectJournalDays
 * @description The journal notes of every day. The primary is the lowest
 * creation time and then the lowest id, so every device picks the same note.
 * The index is kept until the tree, the nodes or the properties change, so a
 * save does not rebuild it.
 *
 * @example
 * selectJournalDays(state).get("2026-12-01")?.extraIds;
 */
export function selectJournalDays(state: RendererState): ReadonlyMap<DateKey, JournalDay> {
  const current = indexed;
  if (current !== null && DAY_INPUTS.every((input) => current.state[input] === state[input])) {
    return current.days;
  }
  const days = indexDays(state);
  indexed = { state, days };
  return days;
}

/**
 * @name journalNoteIdForDate
 * @description The primary journal note of a day, including one that is still
 * empty, or null when the day has no note.
 *
 * @example
 * journalNoteIdForDate(state, "2026-12-01");
 */
export function journalNoteIdForDate(state: RendererState, dateKey: DateKey): string | null {
  return selectJournalDays(state).get(dateKey)?.primaryId ?? null;
}
