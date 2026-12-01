import type { NoteProperty } from "../contracts/workspace";
import type { RendererState } from "../store/types";
import { JOURNAL_MOOD_PROPERTY_ID } from "./constants";
import type { DateKey } from "./dates";
import { selectJournalDays } from "./days";
import { isMoodLevel, type MoodLevel } from "./moods";

export type JournalEntry = {
  noteId: string;
  dateKey: DateKey;
  title: string;
  mood: MoodLevel | null;
  wordCount: number;
  tagIds: readonly string[];
};

function propertyOf(
  state: RendererState,
  noteId: string,
  propertyId: string,
): NoteProperty | undefined {
  return state.propertiesByNoteId.get(noteId)?.find((property) => property.id === propertyId);
}

export function journalEntryMood(state: RendererState, noteId: string): MoodLevel | null {
  const property = propertyOf(state, noteId, JOURNAL_MOOD_PROPERTY_ID);
  if (property?.value.type !== "select") {
    return null;
  }
  const value = property.value.value;
  return value !== null && isMoodLevel(value) ? value : null;
}

/** Whether an entry carries anything worth surfacing on calendar and lists. */
function hasSubstance(entry: JournalEntry): boolean {
  return entry.wordCount > 0 || entry.mood !== null;
}

const NO_TAG_IDS: readonly string[] = [];

/**
 * Canonical tag ids an entry references, in document order. Structured
 * references are the source of truth, so renaming a tag never breaks the link
 * and text that merely looks like a tag never creates one.
 */
export function journalEntryTagIds(state: RendererState, noteId: string): readonly string[] {
  const targets = state.outgoingReferences.get(noteId);
  if (targets === undefined) {
    return NO_TAG_IDS;
  }
  const ids: string[] = [];
  for (const target of targets) {
    if (target.kind !== "tag" || ids.includes(target.targetId)) {
      continue;
    }
    if (state.tags.has(target.targetId)) {
      ids.push(target.targetId);
    }
  }
  return ids.length === 0 ? NO_TAG_IDS : ids;
}

const PROJECTION_INPUTS = [
  "childrenByParent",
  "nodes",
  "propertiesByNoteId",
  "metadata",
  "outgoingReferences",
  "tags",
] as const satisfies readonly (keyof RendererState)[];

let projected: { state: RendererState; entries: JournalEntry[] } | null = null;

/**
 * Every available journal entry, newest day first. The last projection is
 * reused while the maps it reads keep their identity, so several subscribers
 * share one pass and unrelated store updates cost a handful of comparisons. Days opened but never
 * written to (no words, no mood) stay out, so browsing the calendar never
 * fabricates visible entries.
 */
export function selectJournalEntries(state: RendererState): JournalEntry[] {
  if (
    projected !== null &&
    PROJECTION_INPUTS.every((input) => projected!.state[input] === state[input])
  ) {
    return projected.entries;
  }
  const entries = projectJournalEntries(state);
  projected = { state, entries };
  return entries;
}

function projectJournalEntries(state: RendererState): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const { dateKey, primaryId: noteId } of selectJournalDays(state).values()) {
    const metadata = state.metadata.get(noteId);
    const entry: JournalEntry = {
      noteId,
      dateKey,
      title: metadata?.title ?? "Untitled",
      mood: journalEntryMood(state, noteId),
      wordCount: metadata?.wordCount ?? 0,
      tagIds: journalEntryTagIds(state, noteId),
    };
    if (hasSubstance(entry)) {
      entries.push(entry);
    }
  }
  entries.sort((left, right) => right.dateKey.localeCompare(left.dateKey));
  return entries;
}

export function sameJournalEntries(
  left: readonly JournalEntry[],
  right: readonly JournalEntry[],
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        entry.noteId === other.noteId &&
        entry.dateKey === other.dateKey &&
        entry.title === other.title &&
        entry.mood === other.mood &&
        entry.wordCount === other.wordCount &&
        entry.tagIds.length === other.tagIds.length &&
        entry.tagIds.every((tagId, tagIndex) => tagId === other.tagIds[tagIndex])
      );
    })
  );
}

export function selectEntryDateKeys(state: RendererState): ReadonlySet<DateKey> {
  return new Set(selectJournalEntries(state).map((entry) => entry.dateKey));
}

export function sameDateKeySet(left: ReadonlySet<DateKey>, right: ReadonlySet<DateKey>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const key of left) {
    if (!right.has(key)) {
      return false;
    }
  }
  return true;
}
