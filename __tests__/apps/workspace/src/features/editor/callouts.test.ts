import assert from "node:assert/strict";
import { EditorState, TextSelection } from "prosemirror-state";
import { test } from "vitest";
import {
  parseProductMarkdown,
  productSchema,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import { calloutTitleEnter, insertCallout } from "@/features/editor/schema/callouts";

function roundTrip(markdown: string): string {
  return serializeProductMarkdown(parseProductMarkdown(markdown));
}

test("a callout round-trips as an Obsidian blockquote", () => {
  for (const markdown of [
    "> [!note]",
    "> [!warning] Mind the gap",
    "> [!tip]- Folded **title**\n> Body line",
    "> [!NOTE]\n> GitHub alert body",
    "> [!example]+\n> - one\n> - two",
  ]) {
    assert.equal(roundTrip(roundTrip(markdown)), roundTrip(markdown), markdown);
  }
  assert.equal(roundTrip("> [!tip]- Title\n> Body"), "> [!tip]- Title\n> Body");
});

test("the marker line becomes the title and the rest the body", () => {
  const callout = parseProductMarkdown("> [!warning] Heads up\n> Body").firstChild;

  assert.equal(callout?.type.name, "callout");
  assert.equal(callout?.attrs.kind, "warning");
  assert.equal(callout?.childCount, 2);
  assert.equal(callout?.child(0).textContent, "Heads up");
  assert.equal(callout?.child(1).textContent, "Body");
});

test("a quote that only mentions a marker stays a quote", () => {
  for (const markdown of ["> \\[!note] literal", "> see [!note] here", "> [!note]text"]) {
    assert.equal(parseProductMarkdown(markdown).firstChild?.type.name, "blockquote", markdown);
  }
});

test("inserting a callout keeps the line as its body, and Enter leaves the title", () => {
  const doc = productSchema.node("doc", null, [
    productSchema.node("paragraph", null, productSchema.text("body")),
  ]);
  let state = EditorState.create({ doc });
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, 3)));

  insertCallout("tip")(state, (tr) => {
    state = state.apply(tr);
  });

  assert.equal(serializeProductMarkdown(state.doc), "> [!tip]\n> body");

  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));
  calloutTitleEnter(state, (tr) => {
    state = state.apply(tr);
  });

  assert.equal(state.doc.firstChild?.childCount, 3);
  assert.equal(state.selection.$from.index(-1), 1);
});
