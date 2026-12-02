import type { NoteProperty, WorkspaceOperation } from "../contracts/workspace";
import type { RendererState } from "../store/types";
import {
  JOURNAL_DATE_PROPERTY_ID,
  JOURNAL_MOOD_PROPERTY_ID,
  JOURNAL_ROOT_ID,
  JOURNAL_ROOT_TITLE,
} from "./constants";
import type { DateKey } from "./dates";
import { MOOD_PROPERTY_OPTIONS, type MoodLevel } from "./moods";

export type JournalEntryDraft = {
  noteId: string;
  dateKey: DateKey;
  at: number;
};

/**
 * @name emptyEntryDocument
 * @description The document a journal entry starts with: one empty paragraph.
 *
 * @example
 * const documentJson = emptyEntryDocument();
 */
export function emptyEntryDocument() {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/**
 * @name journalDateProperty
 * @description The property that makes a note under the journal folder the
 * entry for one calendar day.
 *
 * @example
 * const property = journalDateProperty(noteId, "2026-07-08", 0);
 */
export function journalDateProperty(
  noteId: string,
  dateKey: DateKey,
  position: number,
): NoteProperty {
  return {
    noteId,
    id: JOURNAL_DATE_PROPERTY_ID,
    name: "Date",
    value: { valueVersion: 1, type: "date", value: dateKey },
    options: [],
    position,
  };
}

/**
 * @name journalMoodProperty
 * @description The select property holding a journal entry's mood, with every
 * mood option persisted so archives stay valid.
 *
 * @example
 * const property = journalMoodProperty(noteId, "good", 1);
 */
export function journalMoodProperty(
  noteId: string,
  mood: MoodLevel,
  position: number,
): NoteProperty {
  return {
    noteId,
    id: JOURNAL_MOOD_PROPERTY_ID,
    name: "Mood",
    value: { valueVersion: 1, type: "select", value: mood },
    options: MOOD_PROPERTY_OPTIONS.map((option) => ({ ...option })),
    position,
  };
}

/**
 * @name journalEntryOperations
 * @description The operations that create the entry of a day, preceded by the
 * ones that create or restore the journal folder when it is missing or in the
 * trash.
 *
 * @example
 * journalEntryOperations(state, { noteId, dateKey: "2026-12-01", at: Date.now() });
 */
export function journalEntryOperations(
  state: RendererState,
  { noteId, dateKey, at }: JournalEntryDraft,
): WorkspaceOperation[] {
  const placement = { parentId: null, position: { type: "last" } } as const;
  const root = state.sourceNodes.get(JOURNAL_ROOT_ID);
  const operations: WorkspaceOperation[] = [];
  if (!root) {
    operations.push({
      type: "create_folder",
      id: JOURNAL_ROOT_ID,
      title: JOURNAL_ROOT_TITLE,
      placement,
      at,
    });
  } else if (root.deletedAt !== null) {
    operations.push({ type: "restore_subtree", rootId: JOURNAL_ROOT_ID, placement, at });
  }
  operations.push(
    {
      type: "create_note",
      id: noteId,
      title: "Untitled",
      placement: { parentId: JOURNAL_ROOT_ID, position: { type: "last" } },
      documentJson: emptyEntryDocument(),
      markdown: "",
      at,
    },
    { type: "set_note_property", property: journalDateProperty(noteId, dateKey, 0), at },
  );
  return operations;
}

/**
 * @name journalMoodOperations
 * @description The operations that set the mood of an entry, or clear it when
 * the mood is null. Clearing an entry without a mood yields nothing.
 *
 * @example
 * journalMoodOperations(state, { noteId, mood: "good", at: Date.now() });
 */
export function journalMoodOperations(
  state: RendererState,
  { noteId, mood, at }: { noteId: string; mood: MoodLevel | null; at: number },
): WorkspaceOperation[] {
  const properties = state.propertiesByNoteId.get(noteId) ?? [];
  const existing = properties.find((property) => property.id === JOURNAL_MOOD_PROPERTY_ID);
  if (mood !== null) {
    const position = existing?.position ?? properties.length;
    return [
      { type: "set_note_property", property: journalMoodProperty(noteId, mood, position), at },
    ];
  }
  if (!existing) return [];
  return [{ type: "remove_note_property", noteId, propertyId: JOURNAL_MOOD_PROPERTY_ID, at }];
}
