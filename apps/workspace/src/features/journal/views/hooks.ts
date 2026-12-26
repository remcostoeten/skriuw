import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { useToday } from "@/shared/format/use-today";
import { useT } from "@/shared/i18n/use-t";
import { onThisDay } from "@skriuw/renderer-core/journal/on-this-day";
import { journalTotals } from "@skriuw/renderer-core/journal/totals";
import {
  journalEntryMood,
  sameJournalEntries,
  selectJournalEntries,
  type JournalEntry,
} from "@skriuw/renderer-core/journal/entries";
import { journalNoteIdForDate } from "@skriuw/renderer-core/journal/days";
import { journalDayState } from "../day-state";
import { anniversaryLabel } from "../text";
import { projectJournalTags } from "../tags/projection";
import { selectWordGoalHistory, wordGoalStats } from "@skriuw/renderer-core/journal/word-goal";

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
  const selectMood = useCallback(
    (state: RendererState) => (noteId === null ? null : journalEntryMood(state, noteId)),
    [noteId],
  );
  const selectWordCount = useCallback(
    (state: RendererState) => (noteId === null ? 0 : (state.metadata.get(noteId)?.wordCount ?? 0)),
    [noteId],
  );
  const selectDayState = useCallback(
    (state: RendererState) => journalDayState(state, dateKey),
    [dateKey],
  );
  const mood = useRendererSelector(store, selectMood);
  const wordCount = useRendererSelector(store, selectWordCount);
  const dayState = useRendererSelector(store, selectDayState);
  return { selectNoteId, noteId, mood, wordCount, dayState };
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
  const t = useT();
  return useMemo(
    () =>
      onThisDay(entries, dateKey).map(({ entry }) => ({
        entry,
        label: anniversaryLabel(dateKey, entry.dateKey),
      })),
    [entries, dateKey, t],
  );
}

export function useScrollTopOn(key: DateKey) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.scrollTo({ top: 0 });
  }, [key]);
  return ref;
}
