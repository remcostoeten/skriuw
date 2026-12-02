import { expect, test } from "vitest";
import {
  journalNoteIdForDate,
  selectJournalDays,
} from "../../../../../packages/renderer-core/src/journal/days";
import { selectJournalEntries } from "../../../../../packages/renderer-core/src/journal/entries";
import { createInitialState } from "../../../../../packages/renderer-core/src/store/store";
import { DAY, daySnapshot, type DayNote } from "./day-fixture";

const TEXT = [{ type: "paragraph", content: [{ type: "text", text: "word" }] }];

function dayOf(notes: readonly DayNote[]) {
  return selectJournalDays(createInitialState(daySnapshot(notes))).get(DAY);
}

test("the oldest note of a day is its primary", () => {
  const day = dayOf([
    { id: "late", createdAt: 5 },
    { id: "early", createdAt: 3 },
  ]);
  expect(day).toEqual({ dateKey: DAY, primaryId: "early", extraIds: ["late"] });
});

test("notes created at the same time order by plain string", () => {
  const day = dayOf([
    { id: "b", createdAt: 1 },
    { id: "a", createdAt: 1 },
    { id: "B", createdAt: 1 },
  ]);
  expect([day?.primaryId, ...(day?.extraIds ?? [])]).toEqual(["B", "a", "b"]);
});

test("an extra becomes the primary when the primary is in the trash", () => {
  const day = dayOf([
    { id: "first", createdAt: 1, deletedAt: 9 },
    { id: "second", createdAt: 2 },
  ]);
  expect(day).toEqual({ dateKey: DAY, primaryId: "second", extraIds: [] });
});

test("a save keeps the cache and a property change rebuilds it", () => {
  const state = createInitialState(daySnapshot([{ id: "a", createdAt: 1 }]));
  const days = selectJournalDays(state);
  expect(selectJournalDays({ ...state, metadata: new Map(state.metadata) })).toBe(days);
  const changed = { ...state, propertiesByNoteId: new Map() };
  expect(selectJournalDays(changed)).not.toBe(days);
  expect(journalNoteIdForDate(changed, DAY)).toBeNull();
});

test("the entry list has one entry per day and no words of the extras", () => {
  const state = createInitialState(
    daySnapshot([
      { id: "late", createdAt: 5, content: TEXT },
      { id: "early", createdAt: 3, content: TEXT },
    ]),
  );
  expect(selectJournalEntries(state).map(({ noteId, wordCount }) => [noteId, wordCount])).toEqual([
    ["early", 1],
  ]);
});
