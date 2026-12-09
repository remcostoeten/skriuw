import assert from "node:assert/strict";
import { test } from "vitest";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { createProductPlugins, productSchema } from "@/features/editor/schema";

function pressTab(params: string, code: string, from: number, to = from): EditorState {
  const doc = productSchema.node("doc", null, [
    productSchema.node("code_block", { params }, code ? [productSchema.text(code)] : []),
  ]);
  const initial = EditorState.create({ doc, plugins: createProductPlugins() });
  let current = initial.apply(
    initial.tr.setSelection(TextSelection.create(initial.doc, from + 1, to + 1)),
  );
  const view = {
    get state() {
      return current;
    },
    dispatch(transaction: Transaction) {
      current = current.apply(transaction);
    },
  };
  const event = {
    key: "Tab",
    keyCode: 9,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  };
  const handled = current.plugins.some((plugin) =>
    plugin.props.handleKeyDown?.call(plugin, view as never, event as never),
  );
  assert.equal(handled, true);
  return current;
}

test("Tab at the caret inserts one indent unit for the language", () => {
  assert.equal(pressTab("ts", "ab", 1).doc.textContent, "a  b");
  assert.equal(pressTab("php", "ab", 1).doc.textContent, "a    b");
  assert.equal(pressTab("go", "ab", 1).doc.textContent, "a\tb");
});

test("Tab over a selection indents every line it touches", () => {
  const state = pressTab("ts", "one\ntwo\nthree", 1, 6);
  assert.equal(state.doc.textContent, "  one\n  two\nthree");
  assert.equal(state.selection.empty, false);
});

test("Tab in an empty code block keeps focus in the block", () => {
  assert.equal(pressTab("", "", 0).doc.textContent, "  ");
});
