import { parseBlockEmbedSyntax } from "@skriuw/renderer-core/references/block-anchors";
import type { defaultMarkdownParser } from "prosemirror-markdown";

type MarkdownTokenizer = typeof defaultMarkdownParser.tokenizer;
type CoreRuleState = Parameters<Parameters<MarkdownTokenizer["core"]["ruler"]["push"]>[1]>[0];

const PARAGRAPH_FIRST = new Set(["list_item_open", "skriuw_callout_open"]);

/**
 * @name convertBlockEmbeds
 * @description Retags a paragraph that is exactly `![[Note#^id]]` as a block
 * embed. It reads the raw source, so an escaped `\!\[\[` stays text. A list item
 * and a callout must open with a paragraph, so their first line stays text too.
 *
 * @example
 * defaultMarkdownParser.tokenizer.core.ruler.push("skriuw_block_embeds", convertBlockEmbeds);
 */
export function convertBlockEmbeds(state: CoreRuleState): boolean {
  const tokens = state.tokens;
  for (let index = tokens.length - 3; index >= 0; index -= 1) {
    const open = tokens[index];
    const inline = tokens[index + 1];
    if (open?.type !== "paragraph_open" || inline?.type !== "inline") continue;
    if (tokens[index + 2]?.type !== "paragraph_close") continue;
    if (PARAGRAPH_FIRST.has(tokens[index - 1]?.type ?? "")) continue;
    const reference = parseBlockEmbedSyntax(inline.content);
    if (!reference) continue;
    const embed = new state.Token("skriuw_block_embed", "div", 0);
    embed.block = true;
    embed.level = open.level;
    embed.meta = reference;
    tokens.splice(index, 3, embed);
  }
  return true;
}
