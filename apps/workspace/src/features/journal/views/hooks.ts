import { useLayoutEffect, useMemo, useRef } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { useToday } from "@/shared/format/use-today";
import { onThisDay } from "../history/on-this-day";
import { journalTotals } from "../history/totals";
import {
  journalEntryMood,
  journalNoteIdForDate,
  sameJournalEntries,
  selectJournalEntries,
  type JournalEntry,
} from "../model";
import { projectJournalTags } from "../tags/projection";
import { selectWordGoalHistory, wordGoalStats } from "../word-goal";

function selectTagRecords(state: RendererState) {
  return state.tags;
}

export function useEntries(store: RendererStore) {
  const entries = useRendererSelector(store, selectJournalEntries, sameJournalEntries);
  const tagRecords = useRendererSelector(store, selectTagRecords);
  return useMemo(
    () => ({
      entries,
      byDate: new Map(entries.map((entry) => [entry.dateKey, entry])),
      tags: projectJournalTags(tagRecords, entries),
    }),
    [entries, tagRecords],
  );
}

export function useEntry(store: RendererStore, dateKey: DateKey) {
  const selectNoteId = useMemo(
    () => (state: RendererState) => journalNoteIdForDate(state, dateKey),
    [dateKey],
  );
  const noteId = useRendererSelector(store, selectNoteId);
  const mood = useRendererSelector(store, (state) =>
    noteId === null ? null : journalEntryMood(state, noteId),
  );
  const wordCount = useRendererSelector(store, (state) =>
    noteId === null ? 0 : (state.metadata.get(noteId)?.wordCount ?? 0),
  );
  return { selectNoteId, noteId, mood, wordCount };
}

export function useTotals(store: RendererStore, entries: readonly JournalEntry[]) {
  const today = useToday();
  const history = useRendererSelector(store, selectWordGoalHistory);
  return useMemo(() => {
    const stats = history.length === 0 ? null : wordGoalStats(entries, history, today);
    return { ...journalTotals(entries, stats, today), metDates: stats?.metDates };
  }, [entries, history, today]);
}

export function useRecalled(entries: readonly JournalEntry[], dateKey: DateKey) {
  return useMemo(() => onThisDay(entries, dateKey), [entries, dateKey]);
}

export function useScrollTopOn(key: DateKey) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.scrollTo({ top: 0 });
  }, [key]);
  return ref;
}
