export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

export type JsonObject = { [key: string]: JsonValue };

// A reply wrapped in one Markdown code fence, with or without a language.
const CODE_FENCE = /^```[a-z]*\s*\n([\s\S]*?)\n?```$/i;

/**
 * @name parseReplyJson
 * @description Reads a model reply that was asked for as JSON, with or without
 * a code fence around it. Null when it is not JSON.
 *
 * @example
 * const reply = parseReplyJson(run.preview);
 */
export function parseReplyJson(output: string): JsonValue {
  const trimmed = output.trim();
  try {
    const parsed: JsonValue = JSON.parse(CODE_FENCE.exec(trimmed)?.[1] ?? trimmed);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @name isReplyObject
 * @description Narrows a reply value to a plain object.
 *
 * @example
 * if (isReplyObject(reply)) read(reply.name);
 */
export function isReplyObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && value !== undefined && value === Object(value) && !Array.isArray(value);
}

/**
 * @name replyLine
 * @description A reply string on one line, or empty when the value is not a
 * string.
 *
 * @example
 * const title = replyLine(card.title);
 */
export function replyLine(value: JsonValue | undefined): string {
  return value === String(value) ? String(value).replace(/\s+/g, " ").trim() : "";
}
