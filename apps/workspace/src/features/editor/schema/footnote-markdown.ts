import type { defaultMarkdownParser } from "prosemirror-markdown";

type MarkdownTokenizer = typeof defaultMarkdownParser.tokenizer;
type BlockRuleState = Parameters<Parameters<MarkdownTokenizer["block"]["ruler"]["before"]>[2]>[0];
type InlineRuleState = Parameters<Parameters<MarkdownTokenizer["inline"]["ruler"]["before"]>[2]>[0];

const DEFINITION_MARKER = /^\[\^([^\s\][]{1,64})\]:/;
const REFERENCE_MARKER = /^\[\^([^\s\][]{1,64})\]/;

/**
 * @name footnoteDefinitionRule
 * @description Block rule for `[^label]: text`, with further blocks indented by
 * four spaces. It must run before link reference definitions, which would
 * otherwise swallow the line.
 *
 * @example
 * tokenizer.block.ruler.before("reference", "footnote_definition", footnoteDefinitionRule);
 */
export function footnoteDefinitionRule(
  state: BlockRuleState,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if ((state.sCount[startLine] ?? 0) - state.blkIndent >= 4) return false;
  const start = (state.bMarks[startLine] ?? 0) + (state.tShift[startLine] ?? 0);
  const max = state.eMarks[startLine] ?? 0;
  const match = state.src.slice(start, max).match(DEFINITION_MARKER);
  if (!match) return false;
  if (silent) return true;

  const open = state.push("footnote_definition_open", "div", 1);
  open.meta = { label: match[1] };

  const oldBMark = state.bMarks[startLine] ?? 0;
  const oldTShift = state.tShift[startLine] ?? 0;
  const oldSCount = state.sCount[startLine] ?? 0;
  const afterColon = start + match[0].length;
  let position = afterColon;
  while (position < max && /[ \t]/.test(state.src.charAt(position))) position += 1;

  state.bMarks[startLine] = afterColon;
  state.tShift[startLine] = position - afterColon;
  state.blkIndent += 4;
  state.sCount[startLine] = state.blkIndent;
  state.md.block.tokenize(state, startLine, endLine);
  state.blkIndent -= 4;
  state.bMarks[startLine] = oldBMark;
  state.tShift[startLine] = oldTShift;
  state.sCount[startLine] = oldSCount;

  state.push("footnote_definition_close", "div", -1);
  return true;
}

export function footnoteReferenceRule(state: InlineRuleState, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x5b /* [ */) return false;
  const match = state.src.slice(state.pos, state.posMax).match(REFERENCE_MARKER);
  if (!match) return false;
  const next = state.src.charAt(state.pos + match[0].length);
  if (next === "(" || next === "[") return false;
  if (!silent) {
    const token = state.push("footnote_reference", "sup", 0);
    token.meta = { label: match[1] };
  }
  state.pos += match[0].length;
  return true;
}
