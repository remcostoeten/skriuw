import type { CalendarReference, EventOccurrence } from "../contracts/workspace";
import { parseEventMentionId, type EventMention } from "./calendar-mentions";

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
};

function isJsonNode(value: unknown): value is JsonNode {
  return typeof value === "object" && value !== null;
}

function mentionOf(node: JsonNode, noteId: string): CalendarReference | null {
  if (node.type !== "mention_ref") return null;
  const kind = node.attrs?.kind;
  const id = node.attrs?.id;
  if (typeof id !== "string" || id.length === 0) return null;
  if (kind === "day") return { sourceNoteId: noteId, kind, targetId: id, occurrence: "" };
  if (kind !== "event") return null;
  const cut = id.indexOf("@");
  const targetId = cut === -1 ? id : id.slice(0, cut);
  if (targetId.length === 0) return null;
  return {
    sourceNoteId: noteId,
    kind,
    targetId,
    occurrence: cut === -1 ? "" : id.slice(cut + 1),
  };
}

function compareReferences(left: CalendarReference, right: CalendarReference): number {
  return (
    left.kind.localeCompare(right.kind) ||
    left.targetId.localeCompare(right.targetId) ||
    left.occurrence.localeCompare(right.occurrence)
  );
}

/**
 * @name noteCalendarReferences
 * @description The day and event mentions of one note's document, deduplicated
 * and sorted the way storage indexes them.
 * @example noteCalendarReferences("note-1", documentJson)
 */
export function noteCalendarReferences(noteId: string, documentJson: unknown): CalendarReference[] {
  const found = new Map<string, CalendarReference>();
  const pending: unknown[] = [documentJson];
  while (pending.length > 0) {
    const value = pending.pop();
    if (!isJsonNode(value)) continue;
    const reference = mentionOf(value, noteId);
    if (reference) {
      found.set(`${reference.kind}\0${reference.targetId}\0${reference.occurrence}`, reference);
    }
    if (Array.isArray(value.content)) pending.push(...value.content);
  }
  return [...found.values()].sort(compareReferences);
}

/**
 * @name replaceCalendarReferences
 * @description Swaps one note's calendar mentions for those of its new
 * document. Null when they did not change.
 * @example replaceCalendarReferences(state.calendarReferences, "note-1", documentJson)
 */
export function replaceCalendarReferences(
  references: readonly CalendarReference[],
  noteId: string,
  documentJson: unknown,
): CalendarReference[] | null {
  const previous = references.filter((reference) => reference.sourceNoteId === noteId);
  const next = noteCalendarReferences(noteId, documentJson);
  const same =
    previous.length === next.length &&
    previous.every((reference, index) => {
      const other = next[index];
      return other !== undefined && compareReferences(reference, other) === 0;
    });
  if (same) return null;
  return [...references.filter((reference) => reference.sourceNoteId !== noteId), ...next];
}

/**
 * @name occurrenceMention
 * @description The mention of one shown occurrence: the date of a series, or
 * the whole event when it does not repeat.
 * @example occurrenceMention(occurrence)
 */
export function occurrenceMention(occurrence: EventOccurrence): EventMention {
  if (occurrence.seriesId !== null && occurrence.originalStart !== null) {
    const parsed = parseEventMentionId(`${occurrence.seriesId}@${occurrence.originalStart}`);
    if (parsed) return parsed;
  }
  return { eventId: occurrence.eventId, on: null };
}

/**
 * @name eventMentionSources
 * @description The ids of the notes that mention an event, any of its dates
 * when `on` is null.
 * @example eventMentionSources(state.calendarReferences, { eventId: "standup", on: null })
 */
export function eventMentionSources(
  references: readonly CalendarReference[],
  mention: EventMention,
): string[] {
  const sources = new Set<string>();
  for (const reference of references) {
    if (reference.kind !== "event" || reference.targetId !== mention.eventId) continue;
    if (reference.occurrence === "" || mention.on === null || reference.occurrence === mention.on) {
      sources.add(reference.sourceNoteId);
    }
  }
  return [...sources];
}
