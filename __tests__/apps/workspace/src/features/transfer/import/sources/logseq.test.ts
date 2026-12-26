import assert from "node:assert/strict";
import { test } from "vitest";
import { detectImportSource } from "@/features/transfer/import/parsing/bundle";
import type { MarkdownTree } from "@/features/transfer/import/parsing/tree";
import { logseqSource } from "@/features/transfer/import/sources/logseq";
import { importSources } from "@/features/transfer/import/sources/registry";

function graph(files: Record<string, string>): MarkdownTree {
  return {
    directories: ["journals", "pages"],
    files: Object.entries(files).map(([relativePath, content]) => ({ relativePath, content })),
    skipped: 0,
  };
}

test("a graph with dated journals is detected ahead of obsidian", () => {
  const tree = graph({
    "journals/2026_01_05.md": "- met [[Ada]]",
    "pages/Ada.md": "- [[engineer]]",
  });
  assert.equal(detectImportSource(importSources, tree)?.id, "logseq");
  assert.equal(logseqSource.detect(graph({ "pages/Ada.md": "- hi" })), 0);
});

test("journals become journal days and tasks keep their dates", () => {
  const bundle = logseqSource.parse(
    graph({
      "journals/2026_01_05.md": [
        "- TODO send report",
        "  SCHEDULED: <2026-01-07 Wed>",
        "\t- DONE draft",
        "\t  id:: 0f8fad5b-d9cb-469f-a165-70867728950e",
        "- see ((0f8fad5b-d9cb-469f-a165-70867728950e))",
        "- {{embed [[Ada]]}}",
        "-",
      ].join("\n"),
    }),
  );
  const note = bundle.notes[0];
  assert.deepEqual(note?.journalDay, { dateKey: "2026-01-05", mood: null });
  assert.equal(
    note?.markdown,
    [
      "- [ ] send report 📅 2026-01-07",
      "  - [x] draft",
      "- see ((0f8fad5b-d9cb-469f-a165-70867728950e))",
      "- [[Ada]]",
    ].join("\n"),
  );
  assert.deepEqual(bundle.directories, []);
  assert.equal(bundle.warnings.length, 1);
});

test("page properties, tags and namespaced names carry over", () => {
  const bundle = logseqSource.parse(
    graph({
      "pages/work___plans.md": "tags:: [[roadmap]], #q1\nowner:: Ada\n- ship it",
      "pages/empty.md": "-",
    }),
  );
  assert.equal(bundle.notes.length, 1);
  const note = bundle.notes[0];
  assert.equal(note?.title, "work/plans");
  assert.deepEqual(note?.tags, ["roadmap", "q1"]);
  assert.deepEqual(note?.properties, [{ name: "owner", value: { type: "text", value: "Ada" } }]);
  assert.equal(note?.markdown, "- ship it");
  assert.deepEqual(bundle.directories, ["pages"]);
});
