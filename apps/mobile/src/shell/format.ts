const COUNT_FORMAT = new Intl.NumberFormat("en-US");

/**
 * @name formatCount
 * @description A count with thousands separators, in the English the shell's
 * copy is written in.
 *
 * @example
 * formatCount(1284); // "1,284"
 */
export function formatCount(count: number): string {
  return COUNT_FORMAT.format(count);
}

/**
 * @name plural
 * @description A formatted count followed by its noun, in the plural unless
 * the count is exactly one.
 *
 * @example
 * plural(1, "note"); // "1 note"
 */
export function plural(count: number, noun: string, many = `${noun}s`): string {
  return `${formatCount(count)} ${count === 1 ? noun : many}`;
}

/**
 * @name singleLine
 * @description Text for a row or snippet: line breaks and repeated spaces
 * collapse to one space.
 *
 * @example
 * singleLine("Line one\nLine two"); // "Line one Line two"
 */
export function singleLine(text: string): string {
  return text.replace(/\s+/g, " ");
}

/**
 * @name fitsTitleLimit
 * @description Whether a title fits the 512 UTF-8 bytes the core accepts
 * (`MAX_TITLE_BYTES`), which is fewer characters in most scripts than in Latin.
 *
 * @example
 * fitsTitleLimit("Release checklist"); // true
 */
export function fitsTitleLimit(title: string): boolean {
  return new TextEncoder().encode(title).length <= MAX_TITLE_BYTES;
}

export const MAX_TITLE_BYTES = 512;
