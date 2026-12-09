import type { Command } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";

const FOUR_SPACE_LANGUAGES = new Set(["php", "python", "py", "rust", "rs"]);
const TAB_LANGUAGES = new Set(["go"]);

function indentUnitFor(params: string): string {
  const language = params.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (TAB_LANGUAGES.has(language)) return "\t";
  return FOUR_SPACE_LANGUAGES.has(language) ? "    " : "  ";
}

/**
 * @name indentInCodeBlock
 * @description Tab inside a code block indents instead of moving focus. A
 * caret gets one indent unit; a selection indents every line it touches. The
 * unit follows the language: a tab for Go, four spaces for PHP, Python and
 * Rust, two spaces otherwise.
 *
 * @example
 * keymap({ Tab: chainCommands(indentInCodeBlock, sinkListItem(listItem)) });
 */
export const indentInCodeBlock: Command = (state, dispatch) => {
  const { $from, $to, from, to, empty } = state.selection;
  if (!$from.parent.type.spec.code || !$from.sameParent($to)) return false;
  if (!dispatch) return true;
  const unit = indentUnitFor(String($from.parent.attrs.params ?? ""));
  if (empty) {
    dispatch(state.tr.insertText(unit, from, to).scrollIntoView());
    return true;
  }
  const start = $from.start();
  const text = $from.parent.textContent;
  const lineStarts: number[] = [];
  let lineStart = text.lastIndexOf("\n", $from.parentOffset - 1) + 1;
  while (lineStart < $to.parentOffset || lineStarts.length === 0) {
    lineStarts.push(start + lineStart);
    const next = text.indexOf("\n", lineStart);
    if (next === -1) break;
    lineStart = next + 1;
  }
  const tr = state.tr;
  for (const position of [...lineStarts].reverse()) tr.insertText(unit, position);
  const anchor = from === lineStarts[0] ? from : from + unit.length;
  tr.setSelection(TextSelection.create(tr.doc, anchor, to + unit.length * lineStarts.length));
  dispatch(tr.scrollIntoView());
  return true;
};
