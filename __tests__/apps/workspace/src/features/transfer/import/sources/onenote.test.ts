import { expect, test } from "vitest";
import { readFile } from "node:fs/promises";
import { repositoryPath } from "../../../../../../../support/paths";
import type { MarkdownTree } from "@/features/transfer/import/parsing/tree";
import { detectImportSource } from "@/features/transfer/import/parsing/bundle";
import { oneNoteSource } from "@/features/transfer/import/sources/onenote";
import { importSources } from "@/features/transfer/import/sources/registry";

async function fixtureTree(): Promise<MarkdownTree> {
  const content = await readFile(
    repositoryPath("__tests__/fixtures/provider-import/onenote/Sprint review.mht"),
    "utf8",
  );
  return {
    directories: ["Work"],
    files: [{ relativePath: "Work/Sprint review.mht", content, modifiedAt: 1_700_000_000_000 }],
    skipped: 0,
  };
}

test("detects a OneNote single file web page", async () => {
  expect(detectImportSource(importSources, await fixtureTree())?.id).toBe("onenote");
});

test("reads the text, lists, marks and pictures of a page", async () => {
  const bundle = oneNoteSource.parse(await fixtureTree());

  expect(bundle.directories).toEqual(["Work"]);
  expect(bundle.notes).toHaveLength(1);
  const [note] = bundle.notes;
  expect(note?.relativePath).toBe("Work/Sprint review.md");
  expect(note?.title).toBe("Sprint review");
  expect(note?.modifiedAt).toBe(1_700_000_000_000);
  expect(note?.markdown.startsWith("Café notes with **bold** and *slanted* text.")).toBe(true);
  expect(note?.markdown).toContain("- Ship the importer\n- Write the guide");
  expect(note?.markdown).toMatch(/!\[Burndown\]\(\.\.\/_attachments\/[0-9a-f]{32}\.png\)/);
  expect(bundle.embeddedFiles?.size).toBe(1);
  expect(bundle.warnings).toEqual([]);
});

test("skips web pages OneNote did not write and reports them", async () => {
  const tree = await fixtureTree();
  tree.files.push({
    relativePath: "saved.mhtml",
    content: "Content-Type: text/html\n\n<html><body><p>A saved page</p></body></html>",
  });

  const bundle = oneNoteSource.parse(tree);

  expect(bundle.notes).toHaveLength(1);
  expect(bundle.warnings.map((warning) => warning.path)).toEqual(["saved.mhtml"]);
});

test("counts a picture the page does not carry", async () => {
  const bundle = oneNoteSource.parse({
    directories: [],
    files: [
      {
        relativePath: "Lost.mht",
        content:
          'Content-Type: text/html\n\n<html><head><meta name=Generator content="Microsoft OneNote 15"></head><body><p>Text</p><img src="Lost_files/a.png"></body></html>',
      },
    ],
    skipped: 0,
  });

  expect(bundle.notes[0]?.markdown).toContain("(attachment)");
  expect(bundle.warnings[0]?.message).toContain("1 picture");
});
