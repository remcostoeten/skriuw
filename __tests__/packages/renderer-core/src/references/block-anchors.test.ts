import assert from "node:assert/strict";
import { test } from "vitest";
import {
  blockEmbedSyntax,
  parseBlockEmbedSyntax,
  stripBlockAnchor,
  trailingBlockAnchor,
} from "@skriuw/renderer-core/references/block-anchors";

test("a trailing id with a letter names a block", () => {
  assert.deepEqual(trailingBlockAnchor("Ship it ^a1b2c3"), { id: "a1b2c3", index: 7 });
  assert.equal(stripBlockAnchor("Ship it ^a1b2c3"), "Ship it");
  assert.equal(stripBlockAnchor("^a1b2c3"), "");
});

test("powers and carets inside a word stay text", () => {
  for (const line of ["x ^2", "x^abc", "^abc then more"]) {
    assert.equal(trailingBlockAnchor(line), null, line);
    assert.equal(stripBlockAnchor(line), line, line);
  }
});

test("an embed line reads back what was written", () => {
  const syntax = blockEmbedSyntax("C# notes", "a1b2c3");
  assert.equal(syntax, "![[C# notes#^a1b2c3]]");
  assert.deepEqual(parseBlockEmbedSyntax(syntax), { target: "C# notes", anchor: "a1b2c3" });
  for (const other of ["![[Note]]", "[[Note#^a1b2c3]]", "see ![[Note#^a1b2c3]]"]) {
    assert.equal(parseBlockEmbedSyntax(other), null, other);
  }
});
