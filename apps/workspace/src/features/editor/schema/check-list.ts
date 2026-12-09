import { InputRule } from "prosemirror-inputrules";
import { wrapRangeInList } from "prosemirror-schema-list";
import type { EditorState, Transaction } from "prosemirror-state";
import { findWrapping } from "prosemirror-transform";
import { isolateCursorLine } from "./input-rules";
import { productSchema } from "./product-schema";

/**
 * @name wrapLineInCheckList
 * @description Turns the line under the cursor into a check-list item. Only
 * that visual line moves into the task, so the checkbox and the text it
 * belongs to share one row even when the paragraph holds several lines.
 *
 * @example
 * wrapLineInCheckList(view.state, view.dispatch);
 */
export function wrapLineInCheckList(
  state: EditorState,
  dispatch?: (transaction: Transaction) => void,
): boolean {
  const checkList = productSchema.nodes.check_list;
  if (!checkList) return false;
  const transaction = isolateCursorLine(state.tr);
  const range = transaction.selection.$from.blockRange(transaction.selection.$to);
  if (!range || !wrapRangeInList(dispatch ? transaction : null, range, checkList)) return false;
  if (dispatch) dispatch(transaction.scrollIntoView());
  return true;
}

export function checkListInputRule(): InputRule {
  // Matches `[ ]`, `[x]` or `[]` plus a space at the start of a paragraph or right after a line break (U+FFFC).
  return new InputRule(/(?<=^|\ufffc)\s*\[([ xX])?\]\s$/, (state, match, start, end) => {
    const checkList = productSchema.nodes.check_list;
    if (!checkList) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.spec.code) return null;
    if ($start.parentOffset > 0 && $start.nodeBefore?.type !== productSchema.nodes.hard_break) {
      return null;
    }
    const tr = isolateCursorLine(state.tr.delete(start, end));
    const range = tr.selection.$from.blockRange();
    if (!range) return null;
    const wrapping = findWrapping(range, checkList);
    if (!wrapping) return null;
    tr.wrap(range, wrapping);
    if ((match[1] ?? "").toLowerCase() === "x") {
      tr.setNodeMarkup(range.start + 1, undefined, { checked: true });
    }
    return tr;
  });
}
