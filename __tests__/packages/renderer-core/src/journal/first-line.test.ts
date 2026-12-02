import { expect, test } from "vitest";
import { entryFirstLine } from "../../../../../packages/renderer-core/src/journal/first-line";

test.each([
  ["08:05 Frost on the canal. More.", "Frost on the canal."],
  ["# Monday\n\nText", "Text"],
  ["# Monday", ""],
  ["", ""],
  ["25:00 is not a time", "25:00 is not a time"],
  ["08:05no space", "08:05no space"],
  ["Version 1.2 shipped today", "Version 1.2 shipped today"],
  ["Done!", "Done!"],
  ["#tag first", "#tag first"],
  ["x".repeat(200), "x".repeat(160)],
])("the first line of %j is %j", (markdown, expected) => {
  expect(entryFirstLine(markdown)).toBe(expected);
});
