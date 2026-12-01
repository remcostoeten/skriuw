import { expect, test } from "vitest";
import { createInitialState } from "@skriuw/renderer-core/store/store";
import { journalDayState } from "@/features/journal/day-state";
import {
  DAY,
  daySnapshot,
  type DayNote,
} from "../../../../../packages/renderer-core/src/journal/day-fixture";

test.each<[string, DayNote[]]>([
  ["unwritten", []],
  ["open", [{ id: "a", createdAt: 1 }]],
  ["sealed", [{ id: "a", createdAt: 1, sealed: true }]],
  [
    "open",
    [
      { id: "a", createdAt: 1 },
      { id: "b", createdAt: 2, sealed: true },
    ],
  ],
])("a day reads as %s", (expected, notes) => {
  expect(journalDayState(createInitialState(daySnapshot(notes)), DAY)).toBe(expected);
});
