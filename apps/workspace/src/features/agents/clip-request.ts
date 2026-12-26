import { t } from "@/shared/i18n/translate";
import { boundTitle } from "@/features/notes/title";
import type { WebClip } from "@/features/transfer/web-clip";
import { ToolInput, refuse } from "./protocol/input";
import type { JsonObject } from "./protocol/json";

const MAX_MARKDOWN_LENGTH = 2_000_000;
const MAX_TAGS = 20;

function pageUrl(value: string): URL {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {
    refuse(t("agents.clipInvalidAddress"));
  }
  refuse(t("agents.clipInvalidAddress"));
}

/**
 * @name parseClipRequest
 * @description Validates what the browser extension sent. Refuses with a
 * message the extension can show.
 *
 * @example
 * const clip = parseClipRequest({ url: "https://example.com", markdown: "Text" });
 */
export function parseClipRequest(request: JsonObject): WebClip {
  const input = new ToolInput(request);
  const url = pageUrl(input.string("url"));
  const markdown = input.string("markdown").trim();
  if (markdown.length === 0) refuse(t("agents.clipEmpty"));
  if (markdown.length > MAX_MARKDOWN_LENGTH) {
    refuse(t("agents.clipTooLarge"));
  }
  const title = (input.optionalString("title") ?? "").replace(/\s+/g, " ").trim();
  const tags = (input.optionalStringList("tags") ?? []).slice(0, MAX_TAGS);
  return { title: boundTitle(title || url.hostname), url, markdown, tags };
}
