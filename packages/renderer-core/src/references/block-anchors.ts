// An Obsidian block id at the end of a line: `^` and an id that holds at least one letter, so `x ^2` stays text.
const TRAILING_ANCHOR = /(^|\s)\^((?=[0-9-]*[A-Za-z])[A-Za-z0-9-]{1,64})\s*$/;

// A whole line that embeds one block: `![[Note#^id]]`.
const BLOCK_EMBED_LINE = /^!\[\[([^[\]\n]+?)#\^([A-Za-z0-9-]{1,64})\]\]$/;

// Characters a wiki link cannot carry inside its target.
const UNSAFE_TARGET = /[[\]|\r\n]+/g;

export type BlockAnchor = {
  id: string;
  index: number;
};

export type BlockEmbedSyntax = {
  target: string;
  anchor: string;
};

/**
 * @name trailingBlockAnchor
 * @description Reads the block id that ends a line, or null when it has none.
 *
 * @example
 * trailingBlockAnchor("Ship it ^a1b2c3");
 */
export function trailingBlockAnchor(text: string): BlockAnchor | null {
  const match = TRAILING_ANCHOR.exec(text);
  return match?.[2] ? { id: match[2], index: match.index } : null;
}

/**
 * @name stripBlockAnchor
 * @description The text without its trailing block id, for titles and previews.
 *
 * @example
 * stripBlockAnchor("Roadmap ^a1b2c3");
 */
export function stripBlockAnchor(text: string): string {
  const anchor = trailingBlockAnchor(text);
  return anchor ? text.slice(0, anchor.index) : text;
}

/**
 * @name embedTargetName
 * @description A note title as a wiki link can spell it. Titles are compared
 * through this, so a title holding brackets still resolves.
 *
 * @example
 * embedTargetName("Plan [draft]");
 */
export function embedTargetName(title: string): string {
  return title.replace(UNSAFE_TARGET, " ").trim();
}

/**
 * @name blockEmbedSyntax
 * @description The Markdown that embeds one block of a note.
 *
 * @example
 * blockEmbedSyntax("Roadmap", "a1b2c3");
 */
export function blockEmbedSyntax(target: string, anchor: string): string {
  return `![[${embedTargetName(target)}#^${anchor}]]`;
}

/**
 * @name parseBlockEmbedSyntax
 * @description Reads a line that is exactly one block embed, or null.
 *
 * @example
 * parseBlockEmbedSyntax("![[Roadmap#^a1b2c3]]");
 */
export function parseBlockEmbedSyntax(source: string): BlockEmbedSyntax | null {
  const match = BLOCK_EMBED_LINE.exec(source);
  const target = match?.[1]?.trim() ?? "";
  const anchor = match?.[2] ?? "";
  return target && anchor ? { target, anchor } : null;
}
