import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { resolveDueExpression } from "@skriuw/renderer-core/tasks/due-dates";
import type { AiEventDraft } from "@/features/ai/calendar-handoff";
import { isReplyObject, parseReplyJson, replyLine, type JsonValue } from "@/features/ai/reply-json";

const MAX_EVENT_TITLE_LENGTH = 200;
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const UNUSABLE = "The model did not return a usable event. Try again, or pick a different model.";

type AiEventParse = { ok: true; draft: AiEventDraft } | { ok: false; message: string };

function minuteOf(value: JsonValue | undefined): number | null {
  const match = CLOCK.exec(replyLine(value));
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/**
 * @name parseEventPlan
 * @description Reads an event reply. Date words are resolved against the
 * device's today; words it cannot resolve leave the date for the writer.
 *
 * @example
 * const parsed = parseEventPlan(run.preview, todayKey());
 */
export function parseEventPlan(output: string, today: DateKey): AiEventParse {
  const reply = parseReplyJson(output);
  if (!isReplyObject(reply)) return { ok: false, message: UNUSABLE };
  const title = replyLine(reply.title);
  if (title.length === 0 || title.length > MAX_EVENT_TITLE_LENGTH) {
    return { ok: false, message: UNUSABLE };
  }
  const startMinute = minuteOf(reply.start);
  const endMinute = startMinute === null ? null : minuteOf(reply.end);
  return {
    ok: true,
    draft: {
      title,
      day: resolveDueExpression(replyLine(reply.date), today),
      startMinute,
      endMinute:
        startMinute !== null && endMinute !== null && endMinute > startMinute ? endMinute : null,
      calendarName: replyLine(reply.calendar) || null,
    },
  };
}
