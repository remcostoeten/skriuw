import type { defaultMarkdownParser } from "prosemirror-markdown";

type MarkdownTokenizer = typeof defaultMarkdownParser.tokenizer;
type CoreRuleState = Parameters<Parameters<MarkdownTokenizer["core"]["ruler"]["push"]>[1]>[0];

// `[!kind]` with Obsidian's optional fold sign, read from the raw source so an escaped `\[!` stays a quote.
const CALLOUT_MARKER = /^\[!([A-Za-z][\w-]{0,39})\]([+-]?)(?=[ \t\n]|$)/;

/**
 * @name convertCallouts
 * @description Retags a blockquote whose first line is a callout marker, and
 * splits that first paragraph into the title line and the body.
 *
 * @example
 * defaultMarkdownParser.tokenizer.core.ruler.push("skriuw_callouts", convertCallouts);
 */
export function convertCallouts(state: CoreRuleState): boolean {
  const tokens = state.tokens;
  for (let index = 0; index < tokens.length; index += 1) {
    const open = tokens[index];
    const inline = tokens[index + 2];
    if (open?.type !== "blockquote_open" || tokens[index + 1]?.type !== "paragraph_open") continue;
    if (inline?.type !== "inline" || !inline.children) continue;
    const match = inline.content.match(CALLOUT_MARKER);
    const first = inline.children[0];
    if (!match || first?.type !== "text" || !first.content.startsWith(match[0])) continue;
    const close = tokens.find(
      (token, position) =>
        position > index && token.type === "blockquote_close" && token.level === open.level,
    );
    if (!close) continue;
    first.content = first.content.slice(match[0].length).trimStart();
    open.type = "skriuw_callout_open";
    open.meta = { ...open.meta, calloutKind: match[1], calloutFold: match[2] };
    close.type = "skriuw_callout_close";
    const breakAt = inline.children.findIndex(
      (child) => (child.type === "softbreak" || child.type === "hardbreak") && child.level === 0,
    );
    if (breakAt === -1) continue;
    const rest = inline.children.slice(breakAt + 1);
    inline.children = inline.children.slice(0, breakAt);
    if (rest.length === 0) continue;
    const body = new state.Token("inline", "", 0);
    body.content = inline.content.slice(inline.content.indexOf("\n") + 1);
    body.children = rest;
    tokens.splice(
      index + 4,
      0,
      new state.Token("paragraph_open", "p", 1),
      body,
      new state.Token("paragraph_close", "p", -1),
    );
  }
  return true;
}
