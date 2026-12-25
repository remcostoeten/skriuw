import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vitest";
import { detectImportSource } from "@/features/transfer/import/parsing/bundle";
import type { MarkdownTree } from "@/features/transfer/import/parsing/tree";
import { dayOneSource } from "@/features/transfer/import/sources/day-one";
import { importSources } from "@/features/transfer/import/sources/registry";

const fixture = resolve(
  import.meta.dirname,
  "../../../../../../../fixtures/provider-import/day-one",
);

const tree: MarkdownTree = {
  directories: ["photos"],
  files: [
    { relativePath: "Journal.json", content: readFileSync(`${fixture}/Journal.json`, "utf8") },
  ],
  assets: ["photos/0123456789abcdef.jpeg"],
  skipped: 0,
};

test("a Day One export is detected", () => {
  assert.equal(detectImportSource(importSources, tree)?.id, "day-one");
});

test("entries keep their day, tags, place and photos", () => {
  const [walk, short] = dayOneSource.parse(tree).notes;
  assert.ok(walk && short);
  assert.equal(walk.journalDay?.dateKey, "2026-10-08");
  assert.equal(walk.title, "A late walk");
  assert.deepEqual(walk.tags, ["walking"]);
  assert.ok(walk.markdown.includes("![](../photos/0123456789abcdef.jpeg)"));
  assert.deepEqual(walk.properties?.[0]?.value, {
    type: "text",
    value: "Harbour, Harlingen, Netherlands",
  });
  assert.equal(short.journalDay?.dateKey, "2026-10-06");
  assert.ok(!short.markdown.includes("dayone-moment"));
});

test("a second read yields the same paths, so a re-import matches them", () => {
  function paths() {
    return dayOneSource.parse(tree).notes.map((note) => note.relativePath);
  }
  assert.deepEqual(paths(), paths());
});

test("what cannot be imported is reported", () => {
  const messages = dayOneSource.parse(tree).warnings.map((warning) => warning.message);
  assert.equal(messages.length, 1);
  assert.match(messages[0]!, /Videos, recordings and PDFs/);
});
