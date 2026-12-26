import { parseBlockEmbedSyntax } from "@skriuw/renderer-core/references/block-anchors";
import { InputRule } from "prosemirror-inputrules";
import type { Attrs, MarkType, Node as ProseMirrorNode, NodeType } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  NodeSelection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { canJoin, findWrapping } from "prosemirror-transform";
import { createDefaultDiagram } from "../diagrams/model";
import { productSchema } from "./product-schema";

/**
 * @name isolateCursorLine
 * @description Moves the visual line under the selection into a paragraph of
 * its own by turning the hard breaks around it into block splits. Enter in
 * prose adds hard breaks, so one paragraph can hold many lines; block
 * conversions call this so only the line being edited changes type.
 *
 * @example
 * const tr = isolateCursorLine(state.tr.delete(start, end));
 */
export function isolateCursorLine(transaction: Transaction): Transaction {
  const hardBreak = productSchema.nodes.hard_break;
  const { $from, $to } = transaction.selection;
  if (!hardBreak || $from.parent.type !== productSchema.nodes.paragraph || !$from.sameParent($to)) {
    return transaction;
  }
  const contentStart = $from.start();
  let before: number | null = null;
  let after: number | null = null;
  let position = contentStart;
  for (let index = 0; index < $from.parent.childCount; index += 1) {
    const child = $from.parent.child(index);
    if (child.type === hardBreak) {
      if (position < $from.pos) before = position;
      else if (after === null && position >= $to.pos) after = position;
    }
    position += child.nodeSize;
  }
  if (before === null && after === null) return transaction;
  const lineStart = before === null ? contentStart : before + 1;
  if (after !== null) transaction.delete(after, after + 1).split(after);
  if (before !== null) transaction.delete(before, before + 1).split(before);
  const isolatedStart = before === null ? contentStart : before + 2;
  return transaction.setSelection(
    TextSelection.create(
      transaction.doc,
      isolatedStart + ($from.pos - lineStart),
      isolatedStart + ($to.pos - lineStart),
    ),
  );
}

function atLineStart(pattern: RegExp): RegExp {
  // Anchors the pattern at the start of the textblock or right after a hard break (U+FFFC).
  return new RegExp(`(?<=^|\\ufffc)(?:${pattern.source})`);
}

function removeTriggerAndIsolateLine(
  state: EditorState,
  start: number,
  end: number,
): Transaction | null {
  const $start = state.doc.resolve(start);
  if ($start.parent.type.spec.code) return null;
  if ($start.parentOffset > 0 && $start.nodeBefore?.type !== productSchema.nodes.hard_break) {
    return null;
  }
  return isolateCursorLine(state.tr.delete(start, end));
}

function setIsolatedBlockType(
  tr: Transaction,
  nodeType: NodeType,
  attrs: Attrs | null,
): Transaction | null {
  const { $from, $to } = tr.selection;
  if (!$from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), nodeType)) {
    return null;
  }
  return tr.setBlockType($from.pos, $to.pos, nodeType, attrs);
}

/**
 * @name setLineBlockType
 * @description `setBlockType` for the lines under the selection only. In a
 * paragraph that holds several lines joined by hard breaks, the other lines
 * stay prose instead of moving into the new block.
 *
 * @example
 * setLineBlockType(productSchema.nodes.code_block)(view.state, view.dispatch);
 */
export function setLineBlockType(nodeType: NodeType, attrs: Attrs | null = null): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if (!$from.parent.isTextblock || $from.parent.type === nodeType) return false;
    const tr = setIsolatedBlockType(isolateCursorLine(state.tr), nodeType, attrs);
    if (!tr) return false;
    if (dispatch) dispatch(tr.scrollIntoView());
    return true;
  };
}

const CODE_FENCE_LINE = /^```([\w+#.-]*)$/;

/**
 * @name codeFenceOnEnter
 * @description Enter at the end of a line that reads a Markdown fence, with or
 * without a language, turns that line into a code block in that language.
 *
 * @example
 * keymap({ Enter: chainCommands(codeFenceOnEnter, splitBlock) });
 */
export const codeFenceOnEnter: Command = (state, dispatch) => {
  const codeBlock = productSchema.nodes.code_block;
  const hardBreak = productSchema.nodes.hard_break;
  const { $from, empty } = state.selection;
  if (!codeBlock || !empty || $from.parent.type !== productSchema.nodes.paragraph) return false;
  const after = $from.nodeAfter;
  if (after && after.type !== hardBreak) return false;
  let lineStart = $from.start();
  $from.parent.forEach((child, offset) => {
    const position = $from.start() + offset;
    if (child.type === hardBreak && position < $from.pos) lineStart = position + 1;
  });
  const match = CODE_FENCE_LINE.exec(state.doc.textBetween(lineStart, $from.pos, null, "\ufffc"));
  if (!match) return false;
  const tr = removeTriggerAndIsolateLine(state, lineStart, $from.pos);
  const converted = tr && setIsolatedBlockType(tr, codeBlock, { params: match[1] ?? "" });
  if (!converted) return false;
  if (dispatch) dispatch(converted.scrollIntoView());
  return true;
};

/**
 * @name lineTextblockInputRule
 * @description `textblockTypeInputRule` that also fires on a line after a
 * hard break. Only that line becomes the new block, so typing a fence or a
 * heading marker on any line of a multi-line paragraph works.
 *
 * @example
 * lineTextblockInputRule(/```$/, productSchema.nodes.code_block);
 */
export function lineTextblockInputRule(
  pattern: RegExp,
  nodeType: NodeType,
  getAttrs?: (match: RegExpMatchArray) => Attrs | null,
): InputRule {
  return new InputRule(atLineStart(pattern), (state, match, start, end) => {
    const tr = removeTriggerAndIsolateLine(state, start, end);
    return tr && setIsolatedBlockType(tr, nodeType, getAttrs?.(match) ?? null);
  });
}

/**
 * @name lineWrappingInputRule
 * @description `wrappingInputRule` that also fires on a line after a hard
 * break, wrapping only that line. A wrapper of the same type right before it
 * is joined when `joinPredicate` allows it.
 *
 * @example
 * lineWrappingInputRule(/\s*>\s$/, productSchema.nodes.blockquote);
 */
export function lineWrappingInputRule(
  pattern: RegExp,
  nodeType: NodeType,
  getAttrs?: (match: RegExpMatchArray) => Attrs | null,
  joinPredicate?: (match: RegExpMatchArray, node: ProseMirrorNode) => boolean,
): InputRule {
  return new InputRule(atLineStart(pattern), (state, match, start, end) => {
    const tr = removeTriggerAndIsolateLine(state, start, end);
    if (!tr) return null;
    const range = tr.selection.$from.blockRange();
    const wrapping = range && findWrapping(range, nodeType, getAttrs?.(match) ?? null);
    if (!range || !wrapping) return null;
    tr.wrap(range, wrapping);
    const before = tr.doc.resolve(range.start).nodeBefore;
    if (
      before?.type === nodeType &&
      canJoin(tr.doc, range.start) &&
      (!joinPredicate || joinPredicate(match, before))
    ) {
      tr.join(range.start);
    }
    return tr;
  });
}

/**
 * Converts inline markdown delimiters into a mark as the closing delimiter is
 * typed (e.g. `**bold**`). `match[1]` must capture the marked content and the
 * match must end with the closing delimiter; anything before the opening
 * delimiter is left untouched.
 */
export function markInputRule(
  pattern: RegExp,
  markType: MarkType,
  delimiterLength: number,
): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const content = match[1] ?? "";
    if (!content) return null;
    if (state.doc.resolve(start).parent.type.spec.code) return null;
    const prefix = match[0].length - content.length - delimiterLength * 2;
    const openStart = start + prefix;
    const contentStart = openStart + delimiterLength;
    const contentEnd = contentStart + content.length;
    const codeMark = productSchema.marks.code;
    if (
      codeMark &&
      markType !== codeMark &&
      state.doc.rangeHasMark(contentStart, Math.min(contentEnd, end), codeMark)
    ) {
      return null;
    }
    const tr = state.tr;
    if (contentEnd < end) tr.delete(contentEnd, end);
    tr.delete(openStart, contentStart);
    tr.addMark(openStart, openStart + content.length, markType.create());
    tr.removeStoredMark(markType);
    return tr;
  });
}

export function horizontalRuleInputRule(): InputRule {
  return new InputRule(/^(?:---|—-|___|\*\*\*)$/, (state, _match, start, end) => {
    const horizontalRule = productSchema.nodes.horizontal_rule;
    const paragraph = productSchema.nodes.paragraph;
    if (!horizontalRule || !paragraph) return null;
    const tr = state.tr.replaceRangeWith(start, end, horizontalRule.create());
    const afterRule = tr.mapping.map(end);
    if (!tr.doc.resolve(afterRule).nodeAfter) {
      tr.insert(afterRule, paragraph.create());
    }
    tr.setSelection(TextSelection.near(tr.doc.resolve(afterRule), 1));
    return tr.scrollIntoView();
  });
}

export function diagramInputRule(): InputRule {
  return new InputRule(/^```(?:mermaid|diagram)\s$/i, (state, _match, start, end) => {
    const diagram = productSchema.nodes.diagram;
    if (!diagram || state.doc.resolve(start).parent.type.spec.code) return null;
    const inserted = diagram.create({ model: createDefaultDiagram() });
    const tr = state.tr.replaceRangeWith(start, end, inserted);
    let position: number | null = null;
    tr.doc.descendants((candidate, pos) => {
      if (candidate !== inserted) return position === null;
      position = pos;
      return false;
    });
    if (position !== null) tr.setSelection(NodeSelection.create(tr.doc, position));
    return tr.scrollIntoView();
  });
}

const TYPED_BLOCK_EMBED = /!\[\[[^[\]\n\ufffc]+#\^[A-Za-z0-9-]{1,64}\]\]$/;

/**
 * @name blockEmbedInputRule
 * @description Typing the last bracket of `![[Note#^id]]` on a line of its own
 * turns that line into a block embed.
 *
 * @example
 * inputRules({ rules: [blockEmbedInputRule()] });
 */
export function blockEmbedInputRule(): InputRule {
  return new InputRule(atLineStart(TYPED_BLOCK_EMBED), (state, match, start, end) => {
    const reference = parseBlockEmbedSyntax(match[0]);
    const tr = reference && removeTriggerAndIsolateLine(state, start, end);
    const embed = productSchema.nodes.block_embed;
    const paragraph = productSchema.nodes.paragraph;
    if (!reference || !tr || !embed || !paragraph) return null;
    const { $from } = tr.selection;
    const parent = $from.node(-1);
    if ($from.parent.content.size > 0) return null;
    if (!parent.canReplaceWith($from.index(-1), $from.indexAfter(-1), embed)) return null;
    const at = $from.before();
    const node = embed.create(reference);
    tr.replaceWith(at, $from.after(), [node, paragraph.create()]);
    return tr.setSelection(TextSelection.create(tr.doc, at + node.nodeSize + 1));
  });
}
