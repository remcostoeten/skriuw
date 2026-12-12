import assert from "node:assert/strict";
import { test } from "vitest";
import { fitsTitleLimit, formatCount, plural, singleLine } from "@/shell/format";

test("counts carry thousands separators and agree with their noun", () => {
  assert.equal(formatCount(1284), "1,284");
  assert.equal(plural(0, "note"), "0 notes");
  assert.equal(plural(1, "note"), "1 note");
  assert.equal(plural(1284, "entry", "entries"), "1,284 entries");
});

test("text with line breaks fits on one line", () => {
  assert.equal(singleLine("Line one\n\nLine two"), "Line one Line two");
});

test("the title limit counts UTF-8 bytes, not characters", () => {
  assert.equal(fitsTitleLimit("a".repeat(512)), true);
  assert.equal(fitsTitleLimit("a".repeat(513)), false);
  assert.equal(fitsTitleLimit("王".repeat(171)), false);
});
