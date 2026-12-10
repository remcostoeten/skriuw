import { newEventRangeDraft, type EventDraft } from "./editing";

export type QuickEvent = {
  title: string;
  startMinute: number | null;
  endMinute: number | null;
};

// Matches a clock such as 9:00 or 14:30, optionally followed by a dash and an end clock.
const CLOCK_RANGE =
  /(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?:\s*-\s*([01]?\d|2[0-3]):([0-5]\d))?(?=\s|$)/;

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * @name parseQuickEvent
 * @description Reads a typed event: its title, and the first clock or clock
 * range in it as the time. Without a clock the event lasts all day; without
 * an end clock it lasts an hour.
 * @example parseQuickEvent("Lunch with Sanne 12:30-13:15")
 */
export function parseQuickEvent(text: string): QuickEvent {
  const match = CLOCK_RANGE.exec(text);
  if (!match) return { title: collapse(text), startMinute: null, endMinute: null };
  const startMinute = Number(match[1]) * 60 + Number(match[2]);
  const end = match[3] === undefined ? null : Number(match[3]) * 60 + Number(match[4]);
  const title = collapse(
    `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`,
  );
  return {
    title,
    startMinute,
    endMinute: end !== null && end > startMinute ? end : Math.min(1440, startMinute + 60),
  };
}

/**
 * @name quickEventDraft
 * @description A new event draft on `day` from a typed event. Null when the
 * text holds no title.
 * @example quickEventDraft("Dentist 9:30", "2026-12-10", "calendar", "Europe/Amsterdam")
 */
export function quickEventDraft(
  text: string,
  day: string,
  calendarId: string,
  zone: string,
): EventDraft | null {
  const quick = parseQuickEvent(text);
  if (quick.title.length === 0) return null;
  const range =
    quick.startMinute === null
      ? { day, allDay: true }
      : { day, startMinute: quick.startMinute, endMinute: quick.endMinute };
  return { ...newEventRangeDraft(range, calendarId, zone), title: quick.title };
}
