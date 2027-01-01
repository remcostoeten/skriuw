import type {
  CalendarEvent,
  CalendarEventDetail,
  CalendarRecord,
  EventOccurrence,
  WorkspaceOperation,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  allDatesDraft,
  createEventOperations,
  DEFAULT_CALENDAR_ID,
  deleteEventOperations,
  deleteOneDateOperations,
  draftFromOccurrence,
  draftTime,
  duplicateEventDraft,
  movedOccurrenceDraft,
  pastedEventDraft,
  updateAllDatesOperations,
  updateEventOperations,
  updateOneDateOperations,
  type EventDraft,
  type EventRepeat,
  type OccurrenceMoveChange,
  type PasteTarget,
} from "@skriuw/renderer-core/calendar/editing";
import {
  googleDelete,
  googleSave,
  type GoogleCalendarWrite,
} from "@skriuw/renderer-core/calendar/google-writes";
import {
  calendarMoveSteps,
  type CalendarWriteStep,
  type EventContent,
} from "@skriuw/renderer-core/calendar/transfer";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { formatClock } from "@skriuw/renderer-core/calendar/layout";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { googleCalendarWrite, readCalendarEvent } from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { calendarRanges, deviceZone } from "./ranges";
import { setCalendarHidden } from "./visibility";
import { t } from "@/shared/i18n/translate";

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

function isRemoteCalendar(calendars: readonly CalendarRecord[], calendarId: string): boolean {
  const kind = calendars.find((calendar) => calendar.id === calendarId)?.kind;
  return kind !== undefined && kind !== "local";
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
  if (isRemoteCalendar(calendars, occurrence.calendarId)) {
    return runWrite(
      store,
      googleSave(draft, { master, current, occurrence }, recurring ? "one" : "all"),
      t("calendar.moveFailed"),
    );
  }
  const operations = recurring
    ? updateOneDateOperations(master, current, occurrence, draft, newId(), now)
    : updateEventOperations(master, draft, now);
  return runWrite(store, operations, t("calendar.eventNotMoved"));
}

/**
 * @name runSteps
 * @description Runs writes in order and stops at the first that fails, so a
 * copy is never followed by deleting its original after a failed create.
 * @example await runSteps(store, steps, "The event was not moved")
 */
export async function runSteps(
  store: RendererStore,
  steps: readonly CalendarWriteStep[],
  failureMessage: string,
): Promise<boolean> {
  for (const step of steps) {
    if (!(await runWrite(store, step, failureMessage))) return false;
  }
  return true;
}

/**
 * @name editedContent
 * @description The whole event as a draft leaves it: the series time moved
 * by the change of the shown date, and the edited details.
 * @example editedContent(master, occurrence, draft)
 */
export function editedContent(
  master: CalendarEvent,
  occurrence: EventOccurrence,
  draft: EventDraft,
): EventContent {
  const moved = occurrence.seriesId === null ? draft : allDatesDraft(master, occurrence, draft);
  return {
    time: moved === null ? master.time : draftTime(moved),
    details: {
      ...master.details,
      title: draft.title.trim(),
      location: draft.location.trim(),
      description: draft.description,
      reminders: draft.reminders ?? master.details.reminders,
      transparency: draft.transparency ?? master.details.transparency,
    },
    status: draft.status ?? (master.status.status === "tentative" ? "tentative" : "confirmed"),
  };
}

/**
 * @name moveOccurrenceToCalendar
 * @description Moves the whole event of an occurrence, every date of a
 * series included, into another writable calendar, local or Google.
 * @example await moveOccurrenceToCalendar(store, calendars, occurrence, "work")
 */
export async function moveOccurrenceToCalendar(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  occurrence: EventOccurrence,
  calendarId: string,
): Promise<boolean> {
  const from = calendars.find((calendar) => calendar.id === occurrence.calendarId);
  const to = calendars.find((calendar) => calendar.id === calendarId);
  if (!occurrence.editable || !from || !to || to.access === "reader" || from.id === to.id) {
    return false;
  }
  const { master } = await loadEventDetail(occurrence);
  if (master === null) return false;
  const steps = calendarMoveSteps(
    master,
    {
      time: master.time,
      details: master.details,
      status: master.status.status === "tentative" ? "tentative" : "confirmed",
    },
    from,
    to,
    newId(),
    Date.now(),
  );
  if (steps.length === 0) {
    showToast({ message: t("calendar.eventNotMoved") });
    return false;
  }
  const ok = await runSteps(store, steps, t("calendar.eventNotMoved"));
  if (ok) showToast({ message: t("calendar.movedToCalendar", { name: to.name }) });
  return ok;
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
  const ok = await createCopy(
    store,
    calendars,
    duplicateEventDraft(occurrence, master, zone, description),
  );
  if (ok) showToast({ message: t("calendar.duplicated") });
  return ok;
}

async function createCopy(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  draft: EventDraft,
): Promise<boolean> {
  const writableCalendar =
    calendars.find(
      (calendar) => calendar.id === draft.calendarId && calendar.access !== "reader",
    ) ?? calendars.find((calendar) => calendar.access !== "reader");
  const targetDraft = { ...draft, calendarId: writableCalendar?.id ?? DEFAULT_CALENDAR_ID };
  const ok = await (isRemoteCalendar(calendars, targetDraft.calendarId)
    ? runWrite(store, googleSave(targetDraft, null, "all"), t("calendar.copyFailed"))
    : runWrite(
        store,
        createEventOperations(targetDraft, calendars, newId(), Date.now()),
        t("calendar.eventNotCopied"),
      ));
  if (ok) setCalendarHidden(store, targetDraft.calendarId, false);
  return ok;
}

let copiedEvent: EventOccurrence | null = null;

/**
 * @name copyOccurrence
 * @description Keeps an occurrence for a later paste at another moment.
 * @example copyOccurrence(occurrence)
 */
export function copyOccurrence(occurrence: EventOccurrence): void {
  copiedEvent = occurrence;
  showToast({ message: t("calendar.copied") });
}

/**
 * @name copiedOccurrence
 * @description The occurrence the last copy kept, or null.
 * @example const source = copiedOccurrence();
 */
export function copiedOccurrence(): EventOccurrence | null {
  return copiedEvent;
}

/**
 * @name pasteOccurrence
 * @description Creates a standalone copy of the copied event at another
 * moment, as `pastedEventDraft` places it.
 * @example await pasteOccurrence(store, calendars, { kind: "day", day: "2026-12-10" })
 */
export async function pasteOccurrence(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  target: PasteTarget,
): Promise<boolean> {
  const source = copiedEvent;
  if (source === null) return false;
  const { master, current } = await loadEventDetail(source);
  const zone = deviceZone();
  const description = current?.details.description ?? master?.details.description ?? "";
  const draft = pastedEventDraft(source, master, target, zone, description);
  const ok = await createCopy(store, calendars, draft);
  if (ok) showToast({ message: t("calendar.pasted") });
  return ok;
}

/**
 * @name setOccurrenceRepeat
 * @description Changes how the whole event of an occurrence repeats, from the
 * context menu. A custom rule shows as is and is not offered here.
 * @example await setOccurrenceRepeat(store, calendars, occurrence, "weekly")
 */
export async function setOccurrenceRepeat(
  store: RendererStore,
  calendars: readonly CalendarRecord[],
  occurrence: EventOccurrence,
  repeat: Exclude<EventRepeat, "custom">,
): Promise<boolean> {
  if (!occurrence.editable) return false;
  const { master, current } = await loadEventDetail(occurrence);
  if (master === null) return false;
  const zone = deviceZone();
  const description = current?.details.description ?? master.details.description ?? "";
  const shown = draftFromOccurrence(occurrence, master, zone, description);
  if (shown.repeat === repeat) return true;
  const draft: EventDraft = { ...shown, repeat, rrule: null };
  if (isRemoteCalendar(calendars, occurrence.calendarId)) {
    return runWrite(
      store,
      googleSave(draft, { master, current, occurrence }, "all"),
      t("calendar.repeatFailed"),
    );
  }
  const operations =
    occurrence.seriesId === null
      ? updateEventOperations(master, draft, Date.now())
      : updateAllDatesOperations(master, occurrence, draft, Date.now());
  return runWrite(store, operations, t("calendar.repeatNotChanged"));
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
  if (isRemoteCalendar(calendars, occurrence.calendarId)) {
    return runWrite(
      store,
      googleDelete({ master, current, occurrence }, scope),
      t("calendar.deleteFailed"),
    );
  }
  const operations =
    recurring && scope === "one"
      ? deleteOneDateOperations(master, current, occurrence, newId(), now)
      : deleteEventOperations(master.id, now);
  return runWrite(store, operations, t("calendar.eventNotDeleted"));
}

export async function copyOccurrenceDetails(occurrence: EventOccurrence): Promise<void> {
  const zone = deviceZone();
  const title = occurrence.title || t("calendar.untitledEvent");
  const [first, last] = occurrenceDays(occurrence, zone);
  let when: string;
  if (occurrence.start.kind === "date") {
    const days = first === last ? first : `${first} – ${last}`;
    when = `${days} (${t("calendar.allDay")})`;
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
    showToast({ message: t("calendar.detailsCopied") });
  } catch {
    showToast({ message: t("calendar.clipboardFailed") });
  }
}
