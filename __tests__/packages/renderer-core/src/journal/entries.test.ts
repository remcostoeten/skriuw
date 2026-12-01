import assert from "node:assert/strict";
import { test } from "vitest";
import type {
  NoteProperty,
  WorkspaceNode,
  WorkspaceSnapshot,
} from "../../../../../packages/renderer-core/src/contracts/workspace";
import {
  JOURNAL_DATE_PROPERTY_ID,
  JOURNAL_MOOD_PROPERTY_ID,
  JOURNAL_ROOT_ID,
} from "../../../../../packages/renderer-core/src/journal/constants";
import { journalMoodProperty } from "../../../../../packages/renderer-core/src/journal/operations";
import { journalNoteIdForDate } from "../../../../../packages/renderer-core/src/journal/days";
import {
  selectEntryDateKeys,
  selectJournalEntries,
} from "../../../../../packages/renderer-core/src/journal/entries";
import {
  createInitialState,
  createRendererStore,
} from "../../../../../packages/renderer-core/src/store/store";

function node(partial: Partial<WorkspaceNode> & Pick<WorkspaceNode, "id" | "kind">): WorkspaceNode {
  return {
    parentId: null,
    rank: 0,
    title: partial.id,
    icon: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    pinnedAt: null,
    ...partial,
  };
}

function dateProperty(noteId: string, dateKey: string): NoteProperty {
  return {
    noteId,
    id: JOURNAL_DATE_PROPERTY_ID,
    name: "Date",
    value: { valueVersion: 1, type: "date", value: dateKey },
    options: [],
    position: 0,
  };
}

function snapshot(): WorkspaceSnapshot {
  return {
    protocolVersion: 1,
    activeNoteId: "regular",
    nodes: [
      node({ id: "regular", kind: "note", rank: 100 }),
      node({ id: JOURNAL_ROOT_ID, kind: "folder", rank: 200, title: "Journal" }),
      node({ id: "entry-a", kind: "note", parentId: JOURNAL_ROOT_ID, rank: 100 }),
      node({ id: "entry-b", kind: "note", parentId: JOURNAL_ROOT_ID, rank: 200 }),
      node({ id: "entry-empty", kind: "note", parentId: JOURNAL_ROOT_ID, rank: 300 }),
    ],
    documents: [
      { noteId: "regular", documentJson: { type: "doc" }, markdown: "", revision: 1, wordCount: 3 },
      {
        noteId: "entry-a",
        documentJson: { type: "doc" },
        markdown: "a",
        revision: 1,
        wordCount: 5,
      },
      {
        noteId: "entry-b",
        documentJson: { type: "doc" },
        markdown: "b",
        revision: 1,
        wordCount: 0,
      },
      {
        noteId: "entry-empty",
        documentJson: { type: "doc" },
        markdown: "",
        revision: 1,
        wordCount: 0,
      },
    ],
    historyHeaders: [],
    settings: {
      settingsVersion: 1,
      theme: "system",
      compactSidebar: false,
      showPageIcons: true,
      rememberLastNote: true,
      editorFont: "sans",
      editorLineHeight: "1.6",
      showLineNumbers: false,
      editorPlaceholder: "",
    },
    tags: [],
    people: [],
    references: [],
    properties: [
      dateProperty("entry-a", "2026-07-10"),
      dateProperty("entry-b", "2026-07-12"),
      {
        noteId: "entry-b",
        id: JOURNAL_MOOD_PROPERTY_ID,
        name: "Mood",
        value: { valueVersion: 1, type: "select", value: "good" },
        options: [
          { id: "great", label: "Great", color: "green" },
          { id: "good", label: "Good", color: "teal" },
          { id: "neutral", label: "Neutral", color: "gray" },
          { id: "low", label: "Low", color: "amber" },
          { id: "rough", label: "Rough", color: "red" },
        ],
        position: 1,
      },
      dateProperty("entry-empty", "2026-07-15"),
    ],
  };
}

test("the journal subtree stays out of the tree rows and note navigation", () => {
  const state = createInitialState(snapshot());
  assert.ok(!state.visibleIds.includes(JOURNAL_ROOT_ID));
  assert.ok(!state.visibleIds.includes("entry-a"));
  assert.deepEqual(state.noteIds, ["regular"]);
  assert.ok(state.metadata.has("entry-a"));
  assert.ok(state.nodes.has("entry-a"));
});

test("selectJournalEntries keeps dated entries with words or mood, newest first", () => {
  const state = createInitialState(snapshot());
  const entries = selectJournalEntries(state);
  assert.deepEqual(
    entries.map((entry) => [entry.noteId, entry.dateKey, entry.mood, entry.wordCount]),
    [
      ["entry-b", "2026-07-12", "good", 0],
      ["entry-a", "2026-07-10", null, 5],
    ],
  );
  assert.deepEqual([...selectEntryDateKeys(state)].sort(), ["2026-07-10", "2026-07-12"]);
});

test("journalNoteIdForDate also finds still-empty entries", () => {
  const state = createInitialState(snapshot());
  assert.equal(journalNoteIdForDate(state, "2026-07-15"), "entry-empty");
  assert.equal(journalNoteIdForDate(state, "2026-07-10"), "entry-a");
  assert.equal(journalNoteIdForDate(state, "2026-07-11"), null);
});

test("selectJournalEntries reuses its projection until a map it reads changes", () => {
  const store = createRendererStore(createInitialState(snapshot()));
  const first = selectJournalEntries(store.getState());
  store.setActiveNote(null);
  assert.equal(selectJournalEntries(store.getState()), first);
  store.applyOperations([
    { type: "set_note_property", property: journalMoodProperty("entry-a", "great", 1), at: 2 },
  ]);
  const next = selectJournalEntries(store.getState());
  assert.notEqual(next, first);
  assert.equal(next.find((entry) => entry.noteId === "entry-a")?.mood, "great");
});
