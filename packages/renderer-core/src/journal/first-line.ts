const LIMIT = 160;

/**
 * @name entryFirstLine
 * @description The first sentence of an entry's Markdown, without its title
 * heading and without the time stamp the line may start with.
 *
 * @example
 * entryFirstLine("08:05 Frost on the canal. More."); // "Frost on the canal."
 */
export function entryFirstLine(markdown: string): string {
  const line =
    markdown
      .trimStart()
      .replace(/^# [^\n]*(?:\n|$)/, "")
      .trimStart()
      .split("\n", 1)[0] ?? "";
  // Matches an HH:MM stamp followed by one space.
  const text = line.replace(/^(?:[01]\d|2[0-3]):[0-5]\d /, "").trim();
  // Matches up to the first sentence end that a space or the end follows.
  const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
  return sentence.slice(0, LIMIT);
}
