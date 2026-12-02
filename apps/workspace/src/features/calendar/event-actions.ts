import type {
  CalendarEvent,
  CalendarEventDetail,
  CalendarRecord,
  EventOccurrence,
  WorkspaceOperation,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  createEventOperations,
  deleteEventOperations,
  deleteOneDateOperations,
  duplicateEventDraft,
  movedOccurrenceDraft,
  updateEventOperations,
  updateOneDateOperations,
  type OccurrenceMoveChange,
} from "@skriuw/renderer-core/calendar/editing";
import {
  googleDelete,
  googleSave,
  type GoogleCalendarWrite,
} from "@skriuw/renderer-core/calendar/google-writes";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { formatClock } from "@skriuw/renderer-core/calendar/layout";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { googleCalendarWrite, readCalendarEvent } from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { calendarRanges, deviceZone } from "./ranges";

export type LoadedEventDetail = {
  master: CalendarEvent | null;
  current: CalendarEvent | null;
};

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

export async function loadEventDetail(occurrence: EventOccurrence): Promise<LoadedEventDetail> {
  const masterId = occurrence.seriesId ?? occurrence.eventId;
  const master: CalendarEventDetail | null = await readCalendarEvent(masterId);
  if (occurrence.eventId === masterId) {
    return { master: master?.event ?? null, current: master?.event ?? null };
  }
  const current =
    master?.overrides.find((override) => override.id === occurrence.eventId) ??
    (await readCalendarEvent(occurrence.eventId))?.event ??
    null;
  return { master: master?.event ?? null, current };
}

function isGoogleCalendar(calendars: readonly CalendarRecord[], calendarId: string): boolean {
  return calendars.find((calendar) => calendar.id === calendarId)?.kind === "google";
}

async function runWrite(
  store: RendererStore,
  write: WorkspaceOperation[] | GoogleCalendarWrite,
  failureMessage: string,
): Promise<boolean> {
  if (Array.isArray(write) && write.length === 0) return true;
  try {
    if (Array.isArray(write)) await commitOperations(store, write);
    else await googleCalendarWrite(write);
    return true;
  } catch (failure) {
    showToast({ message: `${failureMessage}: ${String(failure)}` });
    return false;
  } finally {
    calendarRanges.invalidate();
  }
}

/**
 * @name moveOccurrence
 * @description Moves or resizes an event directly from the calendar grid or
 * context menu. For recurring events, moves only the dragged/selected date.
 * @example await moveOccurrence(store, calendars, occurrence, { kind: "shiftDays", days: 1 })
 */
export async function moveOccurrence(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  occurrence: EventOccurrence,
  change: OccurrenceMoveChange,
): Promise<boolean> {
  if (!occurrence.editable) return false;
  const { master, current } = await loadEventDetail(occurrence);
  if (master === null) return false;
  const zone = deviceZone();
  const description = current?.details.description ?? master.details.description ?? "";
  const draft = movedOccurrenceDraft(occurrence, master, change, zone, description);
  const now = Date.now();
  const recurring = occurrence.seriesId !== null;
  if (isGoogleCalendar(calendars, occurrence.calendarId)) {
    return runWrite(
      store,
      googleSave(draft, { master, current, occurrence }, recurring ? "one" : "all"),
      "Google did not move the event",
    );
  }
  const operations = recurring
    ? updateOneDateOperations(master, current, occurrence, draft, newId(), now)
    : updateEventOperations(master, draft, now);
  return runWrite(store, operations, "The event was not moved");
}

/**
 * @name moveOccurrenceToCalendar
 * @description Moves a local standalone event into another writable local calendar.
 * @example await moveOccurrenceToCalendar(store, occurrence, "work")
 */
export async function moveOccurrenceToCalendar(
  store: RendererStore,
  occurrence: EventOccurrence,
  calendarId: string,
): Promise<boolean> {
  if (
    !occurrence.editable ||
    occurrence.seriesId !== null ||
    occurrence.calendarId === calendarId
  ) {
    return false;
  }
  return runWrite(
    store,
    [
      {
        type: "update_calendar_event",
        id: occurrence.eventId,
        change: { group: "calendar", calendarId },
        at: Date.now(),
      },
    ],
    "The event was not moved",
  );
}

/**
 * @name duplicateOccurrence
 * @description Creates a standalone copy of an occurrence at the same date and time.
 * @example await duplicateOccurrence(store, calendars, occurrence)
 */
export async function duplicateOccurrence(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  occurrence: EventOccurrence,
): Promise<boolean> {
  const { master, current } = await loadEventDetail(occurrence);
  const zone = deviceZone();
  const description = current?.details.description ?? master?.details.description ?? "";
  const draft = duplicateEventDraft(occurrence, master, zone, description);
  const writableCalendar =
    calendars.find(
      (calendar) => calendar.id === draft.calendarId && calendar.access !== "reader",
    ) ?? calendars.find((calendar) => calendar.access !== "reader");
  const targetDraft = writableCalendar ? { ...draft, calendarId: writableCalendar.id } : draft;
  const ok = isGoogleCalendar(calendars, targetDraft.calendarId)
    ? await runWrite(
        store,
        googleSave(targetDraft, null, "all"),
        "Google did not duplicate the event",
      )
    : await runWrite(
        store,
        createEventOperations(targetDraft, calendars, newId(), Date.now()),
        "The event was not duplicated",
      );
  if (ok) showToast({ message: "Event duplicated." });
  return ok;
}

/**
 * @name deleteOccurrence
 * @description Deletes an event or cancels one date of a recurring series.
 * @example await deleteOccurrence(store, calendars, occurrence, "one")
 */
export async function deleteOccurrence(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  occurrence: EventOccurrence,
  scope: "one" | "all",
): Promise<boolean> {
  if (!occurrence.editable) return false;
  const { master, current } = await loadEventDetail(occurrence);
  if (master === null) return false;
  const now = Date.now();
  const recurring = occurrence.seriesId !== null;
  if (isGoogleCalendar(calendars, occurrence.calendarId)) {
    return runWrite(
      store,
      googleDelete({ master, current, occurrence }, scope),
      "Google did not delete the event",
    );
  }
  const operations =
    recurring && scope === "one"
      ? deleteOneDateOperations(master, current, occurrence, newId(), now)
      : deleteEventOperations(master.id, now);
  return runWrite(store, operations, "The event was not deleted");
}

export async function copyOccurrenceDetails(occurrence: EventOccurrence): Promise<void> {
  const zone = deviceZone();
  const title = occurrence.title || "Untitled event";
  const [first, last] = occurrenceDays(occurrence, zone);
  let when: string;
  if (occurrence.start.kind === "date") {
    when = first === last ? `${first} (All day)` : `${first} – ${last} (All day)`;
  } else {
    const start = new Date(occurrence.startUtc);
    const end = new Date(occurrence.endUtc);
    const startLabel = formatClock(start.getHours() * 60 + start.getMinutes());
    const endLabel = formatClock(end.getHours() * 60 + end.getMinutes());
    when = `${first} ${startLabel}–${endLabel}`;
  }
  const lines = [title, when];
  if (occurrence.location) lines.push(occurrence.location);
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    showToast({ message: "Event details copied." });
  } catch {
    showToast({ message: "Could not copy to clipboard." });
  }
}
