import type {
  CalendarEvent,
  CalendarEventDetails,
  CalendarEventTime,
  EventOccurrence,
} from "../contracts/workspace";
import { allDatesDraft, draftTime, type EventDraft } from "./editing";

type WrittenStatus = "confirmed" | "tentative" | null;

export type GoogleAttendee = {
  email: string;
  displayName?: string;
  responseStatus?: string;
  organizer?: boolean;
  self?: boolean;
  optional?: boolean;
};

export type GoogleVisibility = "default" | "public" | "private" | "confidential";

export type GoogleCalendarWrite =
  | {
      kind: "create";
      calendarId: string;
      time: CalendarEventTime;
      details: CalendarEventDetails;
      status?: WrittenStatus;
      sharing?: { visibility: GoogleVisibility; attendees: GoogleAttendee[] };
    }
  | {
      kind: "update";
      eventId: string;
      time: CalendarEventTime | null;
      details: CalendarEventDetails;
      status?: WrittenStatus;
    }
  | {
      kind: "updateDate";
      seriesId: string;
      originalStart: string;
      time: CalendarEventTime;
      details: CalendarEventDetails;
      status?: WrittenStatus;
    }
  | {
      kind: "sharing";
      eventId: string;
      visibility: GoogleVisibility;
      attendees: GoogleAttendee[];
    }
  | { kind: "delete"; eventId: string }
  | { kind: "deleteDate"; seriesId: string; originalStart: string }
  | { kind: "move"; eventId: string; calendarId: string };

export type GoogleTarget = {
  master: CalendarEvent;
  current: CalendarEvent | null;
  occurrence: EventOccurrence;
};

function detailsOf(base: CalendarEventDetails | null, draft: EventDraft): CalendarEventDetails {
  return {
    reminders: draft.reminders ?? base?.reminders ?? [],
    transparency: draft.transparency ?? base?.transparency ?? "busy",
    title: draft.title.trim(),
    location: draft.location.trim(),
    description: draft.description,
  };
}

function statusOf(draft: EventDraft): { status?: WrittenStatus } {
  return draft.status === undefined ? {} : { status: draft.status };
}

function withoutRule(time: CalendarEventTime): CalendarEventTime {
  return { ...time, rrule: null, rdates: [], exdates: [] };
}

/**
 * @name googleSave
 * @description The Google change that saves a draft: a new event, the row
 * itself, one date of a series or the whole series.
 * @example googleSave(draft, null, "all")
 */
export function googleSave(
  draft: EventDraft,
  target: GoogleTarget | null,
  scope: "one" | "all",
): GoogleCalendarWrite {
  if (target === null) {
    return {
      kind: "create",
      calendarId: draft.calendarId,
      time: draftTime(draft),
      details: detailsOf(null, draft),
      ...statusOf(draft),
    };
  }
  const { master, current, occurrence } = target;
  const recurring = occurrence.seriesId !== null;
  if (recurring && scope === "one") {
    const time = withoutRule(draftTime({ ...draft, repeat: "none" }));
    if (current !== null && current.seriesId !== null) {
      return {
        kind: "update",
        eventId: current.id,
        time,
        details: detailsOf(current.details, draft),
        ...statusOf(draft),
      };
    }
    return {
      kind: "updateDate",
      seriesId: master.id,
      originalStart: occurrence.originalStart ?? "",
      time,
      details: detailsOf(master.details, draft),
      ...statusOf(draft),
    };
  }
  if (recurring) {
    const moved = allDatesDraft(master, occurrence, draft);
    return {
      kind: "update",
      eventId: master.id,
      time: moved === null ? null : draftTime(moved),
      details: detailsOf(master.details, draft),
      ...statusOf(draft),
    };
  }
  return {
    kind: "update",
    eventId: master.id,
    time: draftTime(draft),
    details: detailsOf(master.details, draft),
    ...statusOf(draft),
  };
}

/**
 * @name googleDelete
 * @description The Google change that deletes one date of a series or the
 * whole event.
 * @example googleDelete(target, "one")
 */
export function googleDelete(target: GoogleTarget, scope: "one" | "all"): GoogleCalendarWrite {
  const { master, current, occurrence } = target;
  if (occurrence.seriesId !== null && scope === "one") {
    if (current !== null && current.seriesId !== null) {
      return { kind: "delete", eventId: current.id };
    }
    return {
      kind: "deleteDate",
      seriesId: master.id,
      originalStart: occurrence.originalStart ?? "",
    };
  }
  return { kind: "delete", eventId: master.id };
}
