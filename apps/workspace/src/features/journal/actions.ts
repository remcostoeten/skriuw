import { commitOperations } from "@/store/commit";
import { trashSubtree } from "@/features/notes/operations";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { updateSettings } from "@/store/settings";
import { changeWordGoal } from "@skriuw/renderer-core/journal/word-goal";
import {
  journalEntryOperations,
  journalMoodOperations,
} from "@skriuw/renderer-core/journal/operations";
import { journalNoteIdForDate } from "@skriuw/renderer-core/journal/days";
import { type MoodLevel } from "@skriuw/renderer-core/journal/moods";

function reportRejection(action: string) {
  return (error: unknown) => {
    console.error(`${action} rejected`, error);
  };
}

/**
 * The entry note backing `dateKey`, created on first visit. Creation never
 * touches the workspace's active note, so the notes route keeps whatever was
 * open there.
 */
export function ensureJournalEntry(store: RendererStore, dateKey: DateKey): string {
  const state = store.getState();
  const existing = journalNoteIdForDate(state, dateKey);
  if (existing !== null) {
    return existing;
  }
  const noteId = crypto.randomUUID();
  const operations = journalEntryOperations(state, { noteId, dateKey, at: Date.now() });
  void commitOperations(store, operations).catch(reportRejection("create journal entry"));
  return noteId;
}

export function setJournalMood(store: RendererStore, noteId: string, mood: MoodLevel | null): void {
  const operations = journalMoodOperations(store.getState(), { noteId, mood, at: Date.now() });
  if (operations.length === 0) return;
  void commitOperations(store, operations).catch(reportRejection("set journal mood"));
}

export function deleteJournalEntry(store: RendererStore, noteId: string): void {
  trashSubtree(store, noteId);
}

/**
 * @name setJournalWordGoal
 * @description Sets the daily word goal from today on; zero turns it off.
 * Earlier days keep the goal that applied to them, and an unchanged goal
 * queues no settings write.
 *
 * @example
 * setJournalWordGoal(store, 500);
 */
export function setJournalWordGoal(store: RendererStore, words: number): void {
  const current = store.getState().settings;
  const settings = changeWordGoal(current, words, todayKey());
  if (settings !== current) {
    updateSettings(store, settings);
  }
}
