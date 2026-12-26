import assert from "node:assert/strict";
import { test } from "vitest";
import { EditorState, TextSelection, type Plugin } from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";
import { createNativeCaretPlugin } from "@/features/editor/focus/native-caret";
import { productSchema } from "@/features/editor/schema";

function documentWithList() {
  return productSchema.node("doc", null, [
    productSchema.node("paragraph", null, productSchema.text("intro")),
    productSchema.node("bullet_list", null, [
      productSchema.node("list_item", null, [
        productSchema.node("paragraph", null, productSchema.text("nested")),
      ]),
    ]),
  ]);
}

function decorationsOf(plugin: Plugin, state: EditorState): DecorationSet | null {
  const decorations = plugin.props.decorations;
  return (decorations?.call(plugin, state) as DecorationSet | null | undefined) ?? null;
}

function stateAt(position: number): EditorState {
  const doc = documentWithList();
  return EditorState.create({ doc, selection: TextSelection.create(doc, position) });
}

test("marks only the textblock holding the caret, however deeply it sits", () => {
  const plugin = createNativeCaretPlugin();
  const marked = decorationsOf(plugin, stateAt(11))?.find() ?? [];
  assert.equal(marked.length, 1);
  const state = stateAt(11);
  assert.equal(state.doc.nodeAt(marked[0]!.from)?.type.name, "paragraph");
  assert.equal(state.doc.nodeAt(marked[0]!.from)?.textContent, "nested");
});

test("reuses the marker while the caret stays in the same block", () => {
  const plugin = createNativeCaretPlugin();
  const state = stateAt(2);
  const moved = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4)));
  assert.equal(decorationsOf(plugin, state), decorationsOf(plugin, moved));
});
