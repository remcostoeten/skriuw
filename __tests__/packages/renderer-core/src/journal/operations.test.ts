import { expect, test } from "vitest";
import {
  journalEntryOperations,
  journalMoodOperations,
} from "../../../../../packages/renderer-core/src/journal/operations";
import { createInitialState } from "../../../../../packages/renderer-core/src/store/store";
import { DAY, daySnapshot } from "./day-fixture";

const ENTRY = { noteId: "new", dateKey: DAY, at: 7 };

function types(state: ReturnType<typeof createInitialState>): string[] {
  return journalEntryOperations(state, ENTRY).map(({ type }) => type);
}

test("creates the note and its date under a live journal folder", () => {
  expect(types(createInitialState(daySnapshot([])))).toEqual(["create_note", "set_note_property"]);
});

test("starts by restoring a trashed journal folder", () => {
  expect(types(createInitialState(daySnapshot([], 5)))[0]).toBe("restore_subtree");
});

test("starts by creating a missing journal folder", () => {
  expect(types(createInitialState({ ...daySnapshot([]), nodes: [] }))[0]).toBe("create_folder");
});

test("clearing a mood that is not set writes nothing", () => {
  const state = createInitialState(daySnapshot([{ id: "a", createdAt: 1 }]));
  expect(journalMoodOperations(state, { noteId: "a", mood: null, at: 7 })).toEqual([]);
});
