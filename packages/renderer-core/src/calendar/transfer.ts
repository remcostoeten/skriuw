import type {
  CalendarEvent,
  CalendarEventDetails,
  CalendarEventTime,
  CalendarRecord,
  WorkspaceOperation,
} from "../contracts/workspace";
import { deleteEventOperations } from "./editing";
import type { GoogleCalendarWrite } from "./google-writes";

export type SplitCalendarSeries = Omit<
  Extract<WorkspaceOperation, { type: "split_calendar_series" }>,
  "type"
>;

export type CalendarWriteStep = WorkspaceOperation[] | GoogleCalendarWrite;

export type EventContent = {
  time: CalendarEventTime;
  details: CalendarEventDetails;
  status: "confirmed" | "tentative";
};

/**
 * @name movesInPlace
 * @description Whether an event keeps its row when it moves between these
 * calendars: two local calendars, or two calendars of one Google account.
 * Every other move copies the event and deletes the original.
 * @example movesInPlace(local, work)
 */
export function movesInPlace(from: CalendarRecord, to: CalendarRecord): boolean {
  if (from.kind === "local" && to.kind === "local") return true;
  return from.kind === "google" && to.kind === "google" && from.connectionId === to.connectionId;
}

/**
 * @name calendarMoveSteps
 * @description The writes that move a whole event to another calendar, in
 * order. In place it is one move; across a local and a Google calendar, or
 * two accounts, it creates `content` in the target first and deletes
 * the original after, so a failed delete leaves a copy and never loses it.
 * A read-only calendar on either side plans nothing.
 * @example calendarMoveSteps(master, content, local, google, "id", Date.now())
 */
export function calendarMoveSteps(
  master: CalendarEvent,
  content: EventContent,
  from: CalendarRecord,
  to: CalendarRecord,
  id: string,
  now: number,
): CalendarWriteStep[] {
  if (from.id === to.id || from.access === "reader" || to.access === "reader") return [];
  if (movesInPlace(from, to)) {
    if (to.kind === "google") return [{ kind: "move", eventId: master.id, calendarId: to.id }];
    return [
      [
        {
          type: "update_calendar_event",
          id: master.id,
          change: { group: "calendar", calendarId: to.id },
          at: now,
        },
      ],
    ];
  }
  const create: CalendarWriteStep =
    to.kind !== "local"
      ? {
          kind: "create",
          calendarId: to.id,
          time: content.time,
          details: content.details,
          status: content.status,
        }
      : [
          {
            type: "create_calendar_event",
            event: {
              id,
              calendarId: to.id,
              uid: `${id}@skriuw.com`,
              seriesId: null,
              originalStart: null,
              splitFrom: null,
              time: content.time,
              details: content.details,
              status: { status: content.status },
              link: master.link,
              createdAt: now,
              updatedAt: now,
            },
          },
        ];
  const remove: CalendarWriteStep =
    from.kind !== "local"
      ? { kind: "delete", eventId: master.id }
      : deleteEventOperations(master.id, now);
  return [create, remove];
}
