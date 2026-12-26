import assert from "node:assert/strict";
import { test } from "vitest";
import {
  hasLosslessMarkdownDocument,
  parseProductMarkdown,
  requiresLosslessMarkdownSource,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import { planMarkdownImport } from "@/features/transfer/markdown";
import { buildRestoreDocument } from "@/features/history/restore";

const frontmatter = "---\ntitle: Exact\naliases:\n  - one\n---\n\n# Body\n";
const unsupported = "---\ntitle: Raw\n---\n\nText with a note[^source].\n";

test("frontmatter remains exact opaque source", () => {
  const document = parseProductMarkdown(frontmatter);

  assert.equal(requiresLosslessMarkdownSource(frontmatter), true);
  assert.equal(hasLosslessMarkdownDocument(document.toJSON()), true);
  assert.equal(serializeProductMarkdown(document), frontmatter);
});

test("footnotes parse as structured nodes", () => {
  const markdown = "Text with a note[^source].\n\n[^source]: Exact source.";
  const document = parseProductMarkdown(markdown);

  assert.equal(requiresLosslessMarkdownSource(markdown), false);
  assert.equal(hasLosslessMarkdownDocument(document.toJSON()), false);
  assert.equal(serializeProductMarkdown(document), markdown);
});

test("history restore keeps unsupported Markdown byte-for-byte", () => {
  const restored = buildRestoreDocument(frontmatter);

  assert.equal(restored.markdown, frontmatter);
  assert.equal(hasLosslessMarkdownDocument(restored.documentJson), true);
});

test("Markdown import reports notes preserved in raw mode", () => {
  const plan = planMarkdownImport(
    {
      directories: [],
      files: [{ relativePath: "Exact.md", content: unsupported }],
      skipped: 0,
    },
    1,
    () => "note-1",
  );

  assert.equal(plan.preservedSources, 1);
  assert.equal(
    plan.contentOperations[0]?.type === "save_document" ? plan.contentOperations[0].markdown : null,
    unsupported,
  );
});
