import type {
  CalendarColor,
  CalendarEvent,
  CalendarEventDetails,
  CalendarEventLink,
  CalendarEventTime,
  CalendarRecord,
  EventOccurrence,
  EventTime,
  WorkspaceOperation,
} from "../contracts/workspace";

export type EventRepeat = "none" | "daily" | "weekly" | "monthly" | "yearly" | "custom";

export type EventDraft = {
  title: string;
  location: string;
  description: string;
  calendarId: string;
  allDay: boolean;
  startDay: string;
  endDay: string;
  startTime: string;
  endTime: string;
  repeat: EventRepeat;
  rrule: string | null;
  zone: string;
  /** Minutes before the start; null keeps the row's or the calendar's. */
  reminders: number[] | null;
  /** Left out keeps the row's value; a new event is busy and confirmed. */
  transparency?: CalendarEventDetails["transparency"];
  status?: "confirmed" | "tentative";
  link?: CalendarEventLink;
};

function sameLink(left: CalendarEventLink, right: CalendarEventLink): boolean {
  return left.noteId === right.noteId && left.taskId === right.taskId;
}

export type NewEventRange = {
  day: string;
  endDay?: string;
  hour?: number | null;
  startMinute?: number | null;
  endMinute?: number | null;
  allDay?: boolean;
  /** A timed range dragged across this many days repeats daily on each of them. */
  repeatDays?: number;
};

export type OccurrenceMoveChange =
  | { kind: "timed"; day: string; startMinute: number; endMinute: number }
  | { kind: "shiftDays"; days: number }
  | { kind: "moveToDay"; day: string };

const FREQUENCIES: Record<Exclude<EventRepeat, "none" | "custom">, string> = {
  daily: "FREQ=DAILY",
  weekly: "FREQ=WEEKLY",
  monthly: "FREQ=MONTHLY",
  yearly: "FREQ=YEARLY",
};

export const DEFAULT_CALENDAR_ID = "calendar";

function shiftDate(day: string, offset: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function dayDiff(fromDay: string, toDay: string): number {
  return Math.round(
    (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000,
  );
}

function clockOfMinute(minute: number): string {
  const normalized = ((Math.round(minute) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function wallOf(time: EventTime): string {
  return time.kind === "date" ? `${time.date}T00:00:00` : time.local;
}

const wallFormatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = wallFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    wallFormatters.set(zone, formatter);
  }
  return formatter;
}

function localWall(utc: number, zone: string): string {
  const parts = wallFormatter(zone).formatToParts(new Date(utc));
  let year = "0000";
  let month = "01";
  let day = "01";
  let hour = "00";
  let minute = "00";
  for (const item of parts) {
    switch (item.type) {
      case "year":
        year = item.value;
        break;
      case "month":
        month = item.value;
        break;
      case "day":
        day = item.value;
        break;
      case "hour":
        hour = item.value;
        break;
      case "minute":
        minute = item.value;
        break;
    }
  }
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/**
 * @name repeatOf
 * @description The simple repeat choice a rule matches, or `custom` for any
 * rule the picker cannot show, so saving keeps that rule as it is.
 * @example repeatOf("FREQ=WEEKLY")
 */
export function repeatOf(rrule: string | null): EventRepeat {
  if (rrule === null) return "none";
  const found = Object.entries(FREQUENCIES).find(([, rule]) => rule === rrule);
  return found ? (found[0] as EventRepeat) : "custom";
}

/**
 * @name draftTime
 * @description The stored time of a draft: dates with an exclusive end for an
 * all-day event, wall times in the draft's zone for a timed one.
 * @example draftTime({ ...draft, allDay: true, startDay: "2026-12-02", endDay: "2026-12-02" })
 */
export function draftTime(draft: EventDraft): CalendarEventTime {
  const rrule =
    draft.repeat === "none"
      ? null
      : draft.repeat === "custom"
        ? draft.rrule
        : FREQUENCIES[draft.repeat];
  if (draft.allDay) {
    const end = draft.endDay < draft.startDay ? draft.startDay : draft.endDay;
    return {
      start: { kind: "date", date: draft.startDay },
      end: { kind: "date", date: shiftDate(end, 1) },
      rrule,
      rdates: [],
      exdates: [],
    };
  }
  const start = `${draft.startDay}T${draft.startTime}:00`;
  let end = `${draft.endDay}T${draft.endTime}:00`;
  if (end < start) end = `${draft.startDay}T${draft.startTime}:00`;
  return {
    start: { kind: "zoned", local: start, tz: draft.zone },
    end: { kind: "zoned", local: end, tz: draft.zone },
    rrule,
    rdates: [],
    exdates: [],
  };
}

/**
 * @name validateDraft
 * @description The first reason a draft cannot be saved, or null.
 * @example validateDraft(draft)
 */
export function validateDraft(draft: EventDraft): string | null {
  if (draft.calendarId === "") return "Choose a calendar.";
  if (draft.startDay === "" || draft.endDay === "") return "Choose a date.";
  if (draft.allDay) {
    return draft.endDay < draft.startDay ? "The end date is before the start date." : null;
  }
  if (!/^\d{2}:\d{2}$/.test(draft.startTime) || !/^\d{2}:\d{2}$/.test(draft.endTime)) {
    return "Enter times as hours and minutes.";
  }
  const start = `${draft.startDay}T${draft.startTime}`;
  const end = `${draft.endDay}T${draft.endTime}`;
  return end < start ? "The event ends before it starts." : null;
}

/**
 * @name newEventDraft
 * @description A draft for a new event on a day: a timed hour from `hour`,
 * or an all-day event without one.
 * @example newEventDraft("2026-12-02", 9, "cal", "Europe/Amsterdam")
 */
export function newEventDraft(
  day: string,
  hour: number | null,
  calendarId: string,
  zone: string,
): EventDraft {
  const start = hour ?? 9;
  function clock(value: number): string {
    return `${String(value).padStart(2, "0")}:00`;
  }
  return {
    title: "",
    location: "",
    description: "",
    calendarId,
    allDay: hour === null,
    startDay: day,
    endDay: start >= 23 ? shiftDate(day, 1) : day,
    startTime: clock(start),
    endTime: clock((start + 1) % 24),
    repeat: "none",
    rrule: null,
    zone,
    reminders: null,
  };
}

/**
 * @name draftFromOccurrence
 * @description A draft of one date as it shows, with the repeat of the row
 * an edit of all dates changes.
 * @example draftFromOccurrence(occurrence, master, "Europe/Amsterdam", "Notes")
 */
export function draftFromOccurrence(
  occurrence: EventOccurrence,
  master: CalendarEvent | null,
  zone: string,
  description: string,
): EventDraft {
  const allDay = occurrence.start.kind === "date";
  const start = allDay
    ? `${wallOf(occurrence.start).slice(0, 10)}T00:00`
    : localWall(occurrence.startUtc, zone);
  const end = allDay
    ? `${shiftDate(wallOf(occurrence.end).slice(0, 10), -1)}T00:00`
    : localWall(occurrence.endUtc, zone);
  const rrule = master?.time.rrule ?? null;
  return {
    title: occurrence.title,
    location: occurrence.location,
    description,
    calendarId: occurrence.calendarId,
    allDay,
    startDay: start.slice(0, 10),
    endDay: end.slice(0, 10) < start.slice(0, 10) ? start.slice(0, 10) : end.slice(0, 10),
    startTime: start.slice(11, 16),
    endTime: end.slice(11, 16),
    repeat: repeatOf(rrule),
    rrule,
    zone,
    reminders: [...occurrence.reminders],
  };
}

function calendarOperation(
  calendars: readonly CalendarRecord[],
  calendarId: string,
  zone: string,
  now: number,
): WorkspaceOperation[] {
  if (calendarId !== DEFAULT_CALENDAR_ID) return [];
  if (calendars.some((calendar) => calendar.id === calendarId)) return [];
  return [
    {
      type: "create_calendar",
      calendar: {
        id: DEFAULT_CALENDAR_ID,
        name: "Calendar",
        color: "blue",
        defaultZone: zone,
        defaultReminders: [10],
        createdAt: now,
        updatedAt: now,
      },
    },
  ];
}

function reminders(draft: EventDraft, calendars: readonly CalendarRecord[]): number[] {
  if (draft.reminders !== null) return draft.reminders;
  if (draft.allDay) return [];
  const calendar = calendars.find((item) => item.id === draft.calendarId);
  return (calendar?.defaultReminders ?? [10]).filter((minutes) => minutes >= 0);
}

/**
 * @name createEventOperations
 * @description The operations that store a new event, with the default local
 * calendar when the event goes there and it does not exist yet.
 * @example createEventOperations(draft, [], "id", Date.now())
 */
export function createEventOperations(
  draft: EventDraft,
  calendars: readonly CalendarRecord[],
  id: string,
  now: number,
): WorkspaceOperation[] {
  const calendarId = calendars.length === 0 ? DEFAULT_CALENDAR_ID : draft.calendarId;
  return [
    ...calendarOperation(calendars, calendarId, draft.zone, now),
    {
      type: "create_calendar_event",
      event: {
        id,
        calendarId,
        uid: `${id}@skriuw.com`,
        seriesId: null,
        originalStart: null,
        splitFrom: null,
        time: draftTime(draft),
        details: {
          title: draft.title.trim(),
          location: draft.location.trim(),
          description: draft.description,
          reminders: reminders(draft, calendars),
          transparency: draft.transparency ?? "busy",
        },
        status: { status: draft.status ?? "confirmed" },
        link: draft.link ?? { noteId: null, taskId: null },
        createdAt: now,
        updatedAt: now,
      },
    },
  ];
}

function sameTime(left: CalendarEventTime, right: CalendarEventTime): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * @name updateEventOperations
 * @description The update groups that turn a stored row into the draft, only
 * those that changed. For a master this changes every date.
 * @example updateEventOperations(event, draft, Date.now())
 */
export function updateEventOperations(
  event: CalendarEvent,
  draft: EventDraft,
  now: number,
  keepTime = false,
): WorkspaceOperation[] {
  const operations: WorkspaceOperation[] = [];
  const details = {
    ...event.details,
    title: draft.title.trim(),
    location: draft.location.trim(),
    description: draft.description,
    reminders: draft.reminders ?? event.details.reminders,
    transparency: draft.transparency ?? event.details.transparency,
  };
  if (JSON.stringify(details) !== JSON.stringify(event.details)) {
    operations.push({
      type: "update_calendar_event",
      id: event.id,
      change: { group: "details", details },
      at: now,
    });
  }
  const time = draftTime(draft);
  if (event.seriesId !== null) {
    time.rrule = null;
  }
  if (!keepTime && !sameTime(time, event.time)) {
    operations.push({
      type: "update_calendar_event",
      id: event.id,
      change: { group: "time", time },
      at: now,
    });
  }
  if (draft.status !== undefined && draft.status !== event.status.status) {
    operations.push({
      type: "update_calendar_event",
      id: event.id,
      change: { group: "status", status: { status: draft.status } },
      at: now,
    });
  }
  if (draft.link !== undefined && !sameLink(draft.link, event.link)) {
    operations.push({
      type: "update_calendar_event",
      id: event.id,
      change: { group: "link", link: draft.link },
      at: now,
    });
  }
  if (event.seriesId === null && draft.calendarId !== event.calendarId) {
    operations.push({
      type: "update_calendar_event",
      id: event.id,
      change: { group: "calendar", calendarId: draft.calendarId },
      at: now,
    });
  }
  return operations;
}

/**
 * @name allDatesDraft
 * @description The draft of a whole series edited from one of its dates, with
 * the start moved by the change of that date, or null when the time is the
 * same. Editing the title of the fourth date never moves the series to it.
 * @example allDatesDraft(master, occurrence, draft)
 */
export function allDatesDraft(
  master: CalendarEvent,
  occurrence: EventOccurrence,
  draft: EventDraft,
): EventDraft | null {
  const shown = draftFromOccurrence(occurrence, master, draft.zone, draft.description);
  const timeChanged =
    shown.allDay !== draft.allDay ||
    shown.startTime !== draft.startTime ||
    shown.endTime !== draft.endTime ||
    shown.startDay !== draft.startDay ||
    shown.endDay !== draft.endDay ||
    shown.repeat !== draft.repeat;
  if (!timeChanged) return null;
  const masterStart = wallOf(master.time.start).slice(0, 10);
  const dayShift = Math.round(
    (Date.parse(`${draft.startDay}T00:00:00Z`) - Date.parse(`${shown.startDay}T00:00:00Z`)) /
      86_400_000,
  );
  const span = Math.round(
    (Date.parse(`${draft.endDay}T00:00:00Z`) - Date.parse(`${draft.startDay}T00:00:00Z`)) /
      86_400_000,
  );
  const startDay = shiftDate(masterStart, dayShift);
  return { ...draft, startDay, endDay: shiftDate(startDay, span) };
}

/**
 * @name updateAllDatesOperations
 * @description Applies a draft of one date to the whole series, moving every
 * date by the change of this one.
 * @example updateAllDatesOperations(master, occurrence, draft, Date.now())
 */
export function updateAllDatesOperations(
  master: CalendarEvent,
  occurrence: EventOccurrence,
  draft: EventDraft,
  now: number,
): WorkspaceOperation[] {
  const moved = allDatesDraft(master, occurrence, draft);
  return moved === null
    ? updateEventOperations(master, draft, now, true)
    : updateEventOperations(master, moved, now);
}

function overrideOf(
  master: CalendarEvent,
  occurrence: EventOccurrence,
  id: string,
  now: number,
): CalendarEvent {
  return {
    ...master,
    id,
    uid: master.uid,
    seriesId: master.id,
    originalStart: occurrence.originalStart,
    splitFrom: null,
    time: {
      start: occurrence.start,
      end: occurrence.end,
      rrule: null,
      rdates: [],
      exdates: [],
    },
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * @name updateOneDateOperations
 * @description Changes one date of a series: its existing override, or a new
 * one that starts as the date it replaces. An override keeps the kind of
 * time of its series.
 * @example updateOneDateOperations(master, current, occurrence, draft, "id", Date.now())
 */
export function updateOneDateOperations(
  master: CalendarEvent,
  current: CalendarEvent | null,
  occurrence: EventOccurrence,
  draft: EventDraft,
  id: string,
  now: number,
): WorkspaceOperation[] {
  const single = { ...draft, repeat: "none" as const, allDay: occurrence.start.kind === "date" };
  if (current !== null && current.seriesId !== null) {
    return updateEventOperations(current, single, now);
  }
  const created = overrideOf(master, occurrence, id, now);
  created.time = { ...draftTime(single), rrule: null };
  created.details = {
    ...master.details,
    title: draft.title.trim(),
    location: draft.location.trim(),
    description: draft.description,
    reminders: draft.reminders ?? master.details.reminders,
    transparency: draft.transparency ?? master.details.transparency,
  };
  if (draft.status !== undefined) created.status = { status: draft.status };
  if (draft.link !== undefined) created.link = draft.link;
  return [{ type: "create_calendar_event", event: created }];
}

/**
 * @name followingTail
 * @description The new series that takes over from the shown date when an
 * edit applies to this and the following dates. Its rule and split mark are
 * filled in by the split planner.
 * @example followingTail(master, draft, "id", Date.now())
 */
export function followingTail(
  master: CalendarEvent,
  draft: EventDraft,
  id: string,
  now: number,
): CalendarEvent {
  return {
    ...master,
    id,
    uid: `${id}@skriuw.com`,
    seriesId: null,
    originalStart: null,
    splitFrom: null,
    time: draftTime(draft),
    details: {
      ...master.details,
      title: draft.title.trim(),
      location: draft.location.trim(),
      description: draft.description,
      reminders: draft.reminders ?? master.details.reminders,
      transparency: draft.transparency ?? master.details.transparency,
    },
    status: {
      status: draft.status ?? (master.status.status === "tentative" ? "tentative" : "confirmed"),
    },
    link: draft.link ?? master.link,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * @name isFirstDate
 * @description Whether an occurrence is the first date of its series, where
 * this and the following dates are all of them.
 * @example isFirstDate(master, occurrence)
 */
export function isFirstDate(master: CalendarEvent, occurrence: EventOccurrence): boolean {
  const start =
    master.time.start.kind === "date" ? master.time.start.date : master.time.start.local;
  return occurrence.originalStart === start;
}

/**
 * @name deleteOneDateOperations
 * @description Hides one date of a series with a cancelled override, never an
 * excluded date, so two devices that each hide a date keep both.
 * @example deleteOneDateOperations(master, null, occurrence, "id", Date.now())
 */
export function deleteOneDateOperations(
  master: CalendarEvent,
  current: CalendarEvent | null,
  occurrence: EventOccurrence,
  id: string,
  now: number,
): WorkspaceOperation[] {
  if (current !== null && current.seriesId !== null) {
    return [
      {
        type: "update_calendar_event",
        id: current.id,
        change: { group: "status", status: { status: "cancelled" } },
        at: now,
      },
    ];
  }
  const created = overrideOf(master, occurrence, id, now);
  created.status = { status: "cancelled" };
  return [{ type: "create_calendar_event", event: created }];
}

export function deleteEventOperations(id: string, now: number): WorkspaceOperation[] {
  return [{ type: "delete_calendar_event", id, at: now }];
}

/**
 * @name newEventRangeDraft
 * @description Builds a new event draft from a clicked or dragged range,
 * supporting 15-minute timed ranges and multi-day all-day ranges.
 * @example newEventRangeDraft({ day: "2026-12-02", startMinute: 615, endMinute: 705 }, "cal", "UTC")
 */
export function newEventRangeDraft(
  range: NewEventRange,
  calendarId: string,
  zone: string,
): EventDraft {
  const startDay = range.day;
  const endDayInput = range.endDay && range.endDay >= startDay ? range.endDay : startDay;
  const isAllDay =
    range.allDay === true ||
    (range.startMinute == null && range.endMinute == null && range.hour === null);
  if (isAllDay) {
    return {
      title: "",
      location: "",
      description: "",
      calendarId,
      allDay: true,
      startDay,
      endDay: endDayInput,
      startTime: "09:00",
      endTime: "10:00",
      repeat: "none",
      rrule: null,
      zone,
      reminders: null,
    };
  }
  const rawStart =
    range.startMinute != null
      ? Math.max(0, Math.min(1425, Math.round(range.startMinute)))
      : (range.hour ?? 9) * 60;
  const rawEnd =
    range.endMinute != null
      ? Math.max(rawStart + 15, Math.min(1440, Math.round(range.endMinute)))
      : Math.min(1440, rawStart + 60);
  const crossesMidnight = rawEnd >= 1440;
  const endDay = crossesMidnight ? shiftDate(startDay, 1) : endDayInput;
  return {
    title: "",
    location: "",
    description: "",
    calendarId,
    allDay: false,
    startDay,
    endDay,
    startTime: clockOfMinute(rawStart),
    endTime: crossesMidnight ? "00:00" : clockOfMinute(rawEnd),
    ...dailyRepeat(range.repeatDays),
    zone,
    reminders: null,
  };
}

function dailyRepeat(days: number | undefined): Pick<EventDraft, "repeat" | "rrule"> {
  if (days === undefined || days < 2) return { repeat: "none", rrule: null };
  return { repeat: "custom", rrule: `FREQ=DAILY;COUNT=${Math.round(days)}` };
}

/**
 * @name movedOccurrenceDraft
 * @description Produces an updated draft for moving or resizing an existing
 * occurrence while keeping its metadata intact.
 * @example movedOccurrenceDraft(occurrence, master, { kind: "shiftDays", days: 1 }, "UTC", "")
 */
export function movedOccurrenceDraft(
  occurrence: EventOccurrence,
  master: CalendarEvent | null,
  change: OccurrenceMoveChange,
  zone: string,
  description: string,
): EventDraft {
  const base = draftFromOccurrence(occurrence, master, zone, description);
  if (change.kind === "timed") {
    const startMinute = Math.max(0, Math.min(1425, Math.round(change.startMinute)));
    const endMinute = Math.max(startMinute + 15, Math.min(1440, Math.round(change.endMinute)));
    const crossesMidnight = endMinute >= 1440;
    return {
      ...base,
      allDay: false,
      startDay: change.day,
      endDay: crossesMidnight ? shiftDate(change.day, 1) : change.day,
      startTime: clockOfMinute(startMinute),
      endTime: crossesMidnight ? "00:00" : clockOfMinute(endMinute),
    };
  }
  const delta = change.kind === "shiftDays" ? change.days : dayDiff(base.startDay, change.day);
  if (delta === 0) return base;
  return {
    ...base,
    startDay: shiftDate(base.startDay, delta),
    endDay: shiftDate(base.endDay, delta),
  };
}

/**
 * @name duplicateEventDraft
 * @description Copies an occurrence into a standalone non-repeating draft.
 * @example duplicateEventDraft(occurrence, master, "UTC", "")
 */
export function duplicateEventDraft(
  occurrence: EventOccurrence,
  master: CalendarEvent | null,
  zone: string,
  description: string,
): EventDraft {
  const base = draftFromOccurrence(occurrence, master, zone, description);
  return { ...base, repeat: "none", rrule: null };
}

export type PasteTarget =
  | { kind: "slot"; day: string; startMinute: number }
  | { kind: "day"; day: string };

/**
 * @name pastedEventDraft
 * @description A standalone non-repeating copy of an occurrence at another
 * moment. On a time slot a timed event starts there and keeps its length; on
 * a day, or for an all-day event, the copy keeps its time of day.
 * @example pastedEventDraft(occurrence, master, { kind: "day", day: "2026-12-10" }, zone, "")
 */
export function pastedEventDraft(
  source: EventOccurrence,
  master: CalendarEvent | null,
  target: PasteTarget,
  zone: string,
  description: string,
): EventDraft {
  const duration = Math.max(15, Math.round((source.endUtc - source.startUtc) / 60_000));
  const change: OccurrenceMoveChange =
    target.kind === "day" || source.start.kind === "date"
      ? { kind: "moveToDay", day: target.day }
      : {
          kind: "timed",
          day: target.day,
          startMinute: target.startMinute,
          endMinute: target.startMinute + duration,
        };
  const moved = movedOccurrenceDraft(source, master, change, zone, description);
  return { ...moved, repeat: "none", rrule: null };
}

export function createCalendarOperation(
  id: string,
  name: string,
  color: CalendarColor,
  zone: string,
  now: number,
): WorkspaceOperation {
  return {
    type: "create_calendar",
    calendar: {
      id,
      name: name.trim() || "Calendar",
      color,
      defaultZone: zone,
      defaultReminders: [10],
      createdAt: now,
      updatedAt: now,
    },
  };
}

export function renameCalendarOperation(id: string, name: string, now: number): WorkspaceOperation {
  return {
    type: "update_calendar",
    id,
    change: { field: "name", name: name.trim() || "Calendar" },
    at: now,
  };
}

export function recolorCalendarOperation(
  id: string,
  color: CalendarColor,
  now: number,
): WorkspaceOperation {
  return {
    type: "update_calendar",
    id,
    change: { field: "color", color },
    at: now,
  };
}

export function deleteCalendarOperation(id: string, now: number): WorkspaceOperation {
  return { type: "delete_calendar", id, at: now };
}
