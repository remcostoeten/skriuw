import assert from "node:assert/strict";
import { EditorState, TextSelection } from "prosemirror-state";
import { test } from "vitest";
import {
  parseProductMarkdown,
  productSchema,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import { insertFootnote } from "@/features/editor/schema/footnotes";

test("references and definitions round-trip", () => {
  for (const markdown of [
    "A claim[^1] and another[^note].\n\n[^1]: First source.\n\n[^note]: **Second** source.",
    "Two paragraphs[^a].\n\n[^a]: First.\n\n    Second.",
    "A reference without text[^missing].",
    "Before.\n\n[^1]: Defined in the middle.\n\nAfter[^1].",
  ]) {
    assert.equal(serializeProductMarkdown(parseProductMarkdown(markdown)), markdown, markdown);
  }
});

test("a definition is not swallowed as a link reference", () => {
  const document = parseProductMarkdown("See[^1].\n\n[^1]: https://example.com");

  assert.equal(document.child(1).type.name, "footnote_def");
  assert.match(serializeProductMarkdown(document), /example\.com/);
});

test("escaped and linked brackets stay text", () => {
  for (const markdown of ["Literal \\[^1\\] text.", "A [^1](https://example.com) link."]) {
    const document = parseProductMarkdown(markdown);
    let references = 0;
    document.descendants((node) => {
      if (node.type.name === "footnote_ref") references += 1;
      return true;
    });
    assert.equal(references, 0, markdown);
  }
});

test("inserting a footnote numbers it and moves to its definition", () => {
  const doc = productSchema.node("doc", null, [
    productSchema.node("paragraph", null, productSchema.text("claim")),
  ]);
  let state = EditorState.create({ doc });
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, 6)));

  insertFootnote(state, (tr) => {
    state = state.apply(tr);
  });
  state = state.apply(state.tr.insertText("source"));

  assert.equal(serializeProductMarkdown(state.doc), "claim[^1]\n\n[^1]: source");
});
