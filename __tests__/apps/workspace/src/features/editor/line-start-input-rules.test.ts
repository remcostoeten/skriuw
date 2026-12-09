import assert from "node:assert/strict";
import { test } from "vitest";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { createProductPlugins, productSchema, setLineBlockType } from "@/features/editor/schema";

type Step = { enter: true } | string;

function emptyState(): EditorState {
  const state = EditorState.create({
    doc: productSchema.node("doc", null, [productSchema.node("paragraph")]),
    plugins: createProductPlugins(),
  });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
}

function run(steps: Step[], initial: EditorState = emptyState()): EditorState {
  let current = initial;
  const view = {
    composing: false,
    get state() {
      return current;
    },
    dispatch(transaction: Transaction) {
      current = current.apply(transaction);
    },
  };
  for (const step of steps) {
    if (typeof step !== "string") {
      const event = {
        key: "Enter",
        keyCode: 13,
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      };
      current.plugins.some((plugin) =>
        plugin.props.handleKeyDown?.call(plugin, view as never, event as never),
      );
      continue;
    }
    for (const character of step) {
      const { from, to } = current.selection;
      const handled = current.plugins.some((plugin) =>
        plugin.props.handleTextInput?.call(plugin, view as never, from, to, character, () =>
          current.tr.insertText(character, from, to),
        ),
      );
      if (!handled) current = current.apply(current.tr.insertText(character, from, to));
    }
  }
  return current;
}

const ENTER = { enter: true } as const;

function blockTypes(state: EditorState): string[] {
  const types: string[] = [];
  state.doc.forEach((node) => types.push(node.type.name));
  return types;
}

test("a fence typed on the line after Enter starts a code block for that line only", () => {
  const state = run(["intro", ENTER, "```", ENTER, "abc", ENTER, "def"]);
  assert.deepEqual(blockTypes(state), ["paragraph", "code_block"]);
  assert.equal(state.doc.firstChild?.textContent, "intro");
  assert.equal(state.doc.lastChild?.textContent, "abc\ndef");
});

test("a fence on a middle line leaves the lines below it as prose", () => {
  const lines = run(["one", ENTER, ENTER, "three"]);
  const emptyMiddleLine = 5;
  const state = run(
    ["```", ENTER],
    lines.apply(lines.tr.setSelection(TextSelection.create(lines.doc, emptyMiddleLine))),
  );
  assert.deepEqual(blockTypes(state), ["paragraph", "code_block", "paragraph"]);
  assert.equal(state.doc.child(0).textContent, "one");
  assert.equal(state.doc.child(2).textContent, "three");
});

test("heading, list and quote markers work on a later line", () => {
  assert.deepEqual(blockTypes(run(["a", ENTER, "## b"])), ["paragraph", "heading"]);
  assert.deepEqual(blockTypes(run(["a", ENTER, "- b"])), ["paragraph", "bullet_list"]);
  assert.deepEqual(blockTypes(run(["a", ENTER, "1. b"])), ["paragraph", "ordered_list"]);
  assert.deepEqual(blockTypes(run(["a", ENTER, "> b"])), ["paragraph", "blockquote"]);
});

test("markers in the middle of a line stay text", () => {
  const state = run(["a ```", ENTER, "b - c"]);
  assert.deepEqual(blockTypes(state), ["paragraph"]);
});

test("a fence at the start of a note still makes a code block", () => {
  const state = run(["```", ENTER, "x", ENTER, "y"]);
  assert.deepEqual(blockTypes(state), ["code_block"]);
  assert.equal(state.doc.firstChild?.textContent, "x\ny");
});

test("a fence with a language sets that language on Enter or space", () => {
  for (const steps of [["```php", ENTER, "echo 1;"], ["```php echo 1;"]] as Step[][]) {
    const state = run(["intro", ENTER, ...steps]);
    assert.deepEqual(blockTypes(state), ["paragraph", "code_block"]);
    assert.equal(state.doc.lastChild?.attrs.params, "php");
    assert.equal(state.doc.lastChild?.textContent, "echo 1;");
  }
});

test("Enter in the middle of a fence line does not open a code block", () => {
  const typed = run(["```php"]);
  const state = run(
    [ENTER],
    typed.apply(typed.tr.setSelection(TextSelection.create(typed.doc, 3))),
  );
  assert.deepEqual(blockTypes(state), ["paragraph"]);
});

test("the code block slash command converts only the caret line", () => {
  let state = run(["hello", ENTER, "aaa"]);
  const codeBlock = productSchema.nodes.code_block!;
  setLineBlockType(codeBlock)(state, (tr) => {
    state = state.apply(tr);
  });
  assert.deepEqual(blockTypes(state), ["paragraph", "code_block"]);
  assert.equal(state.doc.firstChild?.textContent, "hello");
  assert.equal(state.doc.lastChild?.textContent, "aaa");
});
