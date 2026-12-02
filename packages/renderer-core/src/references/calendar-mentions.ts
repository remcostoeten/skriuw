import { isDateKey } from "../journal/dates";
import type { ReferenceKind } from "./types";

export type CalendarMentionKind = "day" | "event";

export type MentionKind = ReferenceKind | CalendarMentionKind;

export type EventMention = {
  eventId: string;
  on: string | null;
};

const HREF_PREFIX = "skriuw://event/";
// Matches an id of 1 to 128 URL-safe characters.
const EVENT_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Matches a date key, or a date key with a whole-second local time.
const OCCURRENCE = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/;

/**
 * @name isCalendarMentionKind
 * @description Whether a mention's stored kind names a day or an event.
 *
 * @example
 * isCalendarMentionKind("day"); // true
 */
export function isCalendarMentionKind(value: unknown): value is CalendarMentionKind {
  return value === "day" || value === "event";
}

function mention(eventId: string, on: string | null): EventMention | null {
  if (!EVENT_ID.test(eventId)) return null;
  if (on === null) return { eventId, on };
  const date = OCCURRENCE.exec(on)?.[1];
  return date !== undefined && isDateKey(date) ? { eventId, on } : null;
}

/**
 * @name parseEventMentionId
 * @description Reads the event and the optional occurrence from an event
 * mention's id. Null when either part is malformed.
 *
 * @example
 * parseEventMentionId("standup@2026-11-30"); // { eventId: "standup", on: "2026-11-30" }
 */
export function parseEventMentionId(id: string): EventMention | null {
  const cut = id.indexOf("@");
  return cut === -1 ? mention(id, null) : mention(id.slice(0, cut), id.slice(cut + 1));
}

/**
 * @name eventMentionId
 * @description The id an event mention stores.
 *
 * @example
 * eventMentionId({ eventId: "standup", on: "2026-11-30" }); // "standup@2026-11-30"
 */
export function eventMentionId({ eventId, on }: EventMention): string {
  return on === null ? eventId : `${eventId}@${on}`;
}

/**
 * @name eventMentionHref
 * @description The link an event mention becomes in Markdown.
 *
 * @example
 * eventMentionHref({ eventId: "dentist", on: null }); // "skriuw://event/dentist"
 */
export function eventMentionHref({ eventId, on }: EventMention): string {
  const query = on === null ? "" : `?on=${encodeURIComponent(on)}`;
  return `${HREF_PREFIX}${eventId}${query}`;
}

/**
 * @name parseEventMentionHref
 * @description Reads an event link from Markdown. Null for every other link,
 * and for an event link with an unknown parameter or a malformed part.
 *
 * @example
 * parseEventMentionHref("skriuw://event/dentist"); // { eventId: "dentist", on: null }
 */
export function parseEventMentionHref(href: string): EventMention | null {
  if (!href.startsWith(HREF_PREFIX)) return null;
  const [eventId = "", query, ...rest] = href.slice(HREF_PREFIX.length).split("?");
  if (rest.length > 0) return null;
  if (query === undefined) return mention(eventId, null);
  const entries = [...new URLSearchParams(query)];
  const [name, on] = entries[0] ?? [];
  if (entries.length !== 1 || name !== "on" || on === undefined) return null;
  return mention(eventId, on);
}
