import type {
  CalendarEvent,
  CalendarEventDetail,
  CalendarRecord,
  EventOccurrence,
} from "@skriuw/renderer-core/contracts/workspace";
import { createEventOperations, DEFAULT_CALENDAR_ID } from "@skriuw/renderer-core/calendar/editing";
import { quickEventDraft } from "@skriuw/renderer-core/calendar/quick-event";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { calendarHash, parseCalendarHash } from "@skriuw/renderer-core/calendar/route";
import { isDateKey, shiftDay, todayKey } from "@skriuw/renderer-core/journal/dates";
import { parseEventMentionId } from "@skriuw/renderer-core/references/calendar-mentions";
import { journalDayHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  provideEventMentionSource,
  type EventMentionSource,
  type EventMentionSuggestion,
  type EventMentionView,
} from "@/features/references/shell";
import { showsCalendar } from "@/features/settings/settings-model";
import { readCalendarEvent } from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { eventTextPieces, type NamedEntity } from "./event-text";
import { calendarRanges, deviceZone } from "./ranges";
import { setCalendarHidden } from "./visibility";
import { t } from "@/shared/i18n/translate";
import { formatLocale } from "@/shared/i18n/format";

type Moment = { day: string; time: string | null };

type Detail = {
  view: EventMentionView;
  day: string;
  stale: boolean;
};

type Mentioning = {
  version: number;
  tags: unknown;
  people: unknown;
  result: readonly EventMentionSuggestion[] | null;
};

const SEARCH_LIMIT = 6;
const MENTIONING_DAYS = 180;
const JOURNAL_DAY = /^#\/journal\/(\d{4}-\d{2}-\d{2})/;

function colorOf(calendarId: string): string | null {
  const calendar = calendarRanges.calendars().find((item) => item.id === calendarId);
  return calendar ? `hsl(var(--project-${calendar.color}))` : null;
}

function momentLabel({ day, time }: Moment, locale?: string): string {
  const withYear = day.slice(0, 4) !== todayKey().slice(0, 4);
  const date = new Date(`${day}T12:00:00`).toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });
  return time === null ? date : `${date}, ${time}`;
}

function eventLabel(title: string, moment: Moment): string {
  return `${title.trim() || t("calendar.untitledEvent")} · ${momentLabel(moment)}`;
}

function occurrenceMoment(occurrence: EventOccurrence): Moment {
  const zone = deviceZone();
  const [day] = occurrenceDays(occurrence, zone);
  if (occurrence.start.kind === "date") return { day, time: null };
  const time = new Date(occurrence.startUtc).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: zone,
  });
  return { day, time };
}

function eventMoment(event: CalendarEvent, on: string | null): Moment {
  const start = event.time.start;
  const local = on ?? (start.kind === "date" ? start.date : start.local);
  return { day: local.slice(0, 10), time: local.length > 10 ? local.slice(11, 16) : null };
}

function detailView(detail: CalendarEventDetail, on: string | null): Omit<Detail, "stale"> {
  const shown =
    on === null
      ? detail.event
      : (detail.overrides.find((override) => override.originalStart === on) ?? detail.event);
  const moment = eventMoment(shown, shown === detail.event ? on : null);
  return {
    view: {
      label: eventLabel(shown.details.title, moment),
      missing: false,
      color: colorOf(shown.calendarId),
    },
    day: moment.day,
  };
}

function contextDay(): string {
  const hash = window.location.hash;
  const journal = JOURNAL_DAY.exec(hash)?.[1];
  if (journal !== undefined && isDateKey(journal)) return journal;
  return parseCalendarHash(hash, todayKey(), "day")?.date ?? todayKey();
}

function rank(occurrence: EventOccurrence, now: number): number {
  return occurrence.endUtc >= now ? occurrence.startUtc - now : now - occurrence.startUtc + 1e15;
}

function named(
  entities: ReadonlyMap<string, { name: string; color: string | null }>,
): NamedEntity[] {
  return [...entities].map(([id, entity]) => ({ id, name: entity.name, color: entity.color }));
}

function suggestionOf(occurrence: EventOccurrence): EventMentionSuggestion {
  return {
    mentionId: occurrence.key,
    label: eventLabel(occurrence.title, occurrenceMoment(occurrence)),
    color: colorOf(occurrence.calendarId),
  };
}

function bestPerSeries(occurrences: Iterable<EventOccurrence>, now: number): EventOccurrence[] {
  const best = new Map<string, EventOccurrence>();
  for (const occurrence of occurrences) {
    const series = occurrence.seriesId ?? occurrence.eventId;
    const kept = best.get(series);
    if (!kept || rank(occurrence, now) < rank(kept, now)) best.set(series, occurrence);
  }
  return [...best.values()].sort((left, right) => rank(left, now) - rank(right, now));
}

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/**
 * @name createEventMentionSource
 * @description Answers event mentions in notes from the calendar: finds
 * events by title, creates one from typed text on the shown journal day or
 * today, labels a mention with its title and date, and opens it in the
 * calendar.
 * @example provideEventMentionSource(createEventMentionSource(store))
 */
export function createEventMentionSource(store: RendererStore): EventMentionSource {
  const listeners = new Set<() => void>();
  const details = new Map<string, Detail>();
  const mentionings = new Map<string, Mentioning>();

  function notify(): void {
    for (const listener of listeners) listener();
  }

  calendarRanges.subscribe(() => {
    for (const detail of details.values()) detail.stale = true;
    notify();
  });

  function read(mentionId: string): Promise<Detail | null> {
    const mention = parseEventMentionId(mentionId);
    if (mention === null) return Promise.resolve(null);
    return readCalendarEvent(mention.eventId).then(
      (detail) => {
        const previous = details.get(mentionId);
        const next: Detail =
          detail === null
            ? {
                view: { label: "", missing: true, color: null },
                day: previous?.day ?? todayKey(),
                stale: false,
              }
            : { ...detailView(detail, mention.on), stale: false };
        details.set(mentionId, next);
        const changed =
          previous === undefined ||
          previous.view.label !== next.view.label ||
          previous.view.missing !== next.view.missing ||
          previous.view.color !== next.view.color;
        if (changed) notify();
        return next;
      },
      (error: unknown) => {
        console.error("event mention read failed", error);
        return null;
      },
    );
  }

  const reading = new Map<string, Promise<Detail | null>>();

  function refresh(mentionId: string): Promise<Detail | null> {
    const pending = reading.get(mentionId);
    if (pending) return pending;
    const started = read(mentionId).finally(() => reading.delete(mentionId));
    reading.set(mentionId, started);
    return started;
  }

  function knownCalendars(): readonly CalendarRecord[] {
    const loaded = calendarRanges.calendars();
    return loaded.length > 0 ? loaded : store.getState().calendars;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    describe(mentionId) {
      const live = calendarRanges.findOccurrence(mentionId);
      if (live) {
        return {
          label: eventLabel(live.title, occurrenceMoment(live)),
          missing: false,
          color: colorOf(live.calendarId),
        };
      }
      const detail = details.get(mentionId);
      if (detail === undefined || detail.stale) void refresh(mentionId);
      return detail?.view ?? null;
    },
    open(mentionId) {
      const live = calendarRanges.findOccurrence(mentionId);
      const known = live ? occurrenceMoment(live).day : details.get(mentionId)?.day;
      function go(day: string): void {
        window.location.hash = showsCalendar(store.getState().settings)
          ? calendarHash("day", day, mentionId)
          : journalDayHash(day);
      }
      if (known !== undefined) {
        go(known);
        return;
      }
      void refresh(mentionId).then((detail) => {
        if (detail && !detail.view.missing) go(detail.day);
      });
    },
    search(query) {
      const needle = query.trim().toLowerCase();
      if (needle.length === 0) return [];
      const today = todayKey();
      const from = shiftDay(today, -30);
      const to = shiftDay(today, 120);
      calendarRanges.ensure(from, to);
      const matching = calendarRanges
        .occurrences(from, to)
        .filter((occurrence) => occurrence.title.toLowerCase().includes(needle));
      return bestPerSeries(matching, Date.now()).slice(0, SEARCH_LIMIT).map(suggestionOf);
    },
    mentioning(kind, id) {
      const today = todayKey();
      const from = shiftDay(today, -MENTIONING_DAYS);
      const to = shiftDay(today, MENTIONING_DAYS);
      calendarRanges.ensure(from, to);
      if (!calendarRanges.loaded(from, to)) return null;
      const { tags, people } = store.getState();
      const key = `${kind}:${id}`;
      const cached = mentionings.get(key);
      const version = calendarRanges.version();
      if (cached?.version === version && cached.tags === tags && cached.people === people) {
        return cached.result;
      }
      const tagList = named(tags);
      const personList = named(people);
      const matching = calendarRanges
        .occurrences(from, to)
        .filter((occurrence) =>
          eventTextPieces(
            `${occurrence.title}\n${occurrence.location}\n${occurrence.description}`,
            tagList,
            personList,
          ).some((piece) => piece.kind === kind && piece.id === id),
        );
      const result = bestPerSeries(matching, Date.now()).map(suggestionOf);
      mentionings.set(key, { version, tags, people, result });
      return result;
    },
    preview(text) {
      const draft = quickEventDraft(text, contextDay(), DEFAULT_CALENDAR_ID, deviceZone());
      if (draft === null) return null;
      const time = draft.allDay ? null : draft.startTime;
      return t("calendar.createPreview", {
        title: draft.title,
        when: momentLabel({ day: draft.startDay, time }, formatLocale()),
      });
    },
    create(text) {
      const calendars = knownCalendars();
      const calendarId =
        calendars.find((calendar) => calendar.kind === "local" && calendar.access !== "reader")
          ?.id ?? DEFAULT_CALENDAR_ID;
      const draft = quickEventDraft(text, contextDay(), calendarId, deviceZone());
      if (draft === null) return null;
      const id = newId();
      const moment = { day: draft.startDay, time: draft.allDay ? null : draft.startTime };
      const created: EventMentionSuggestion = {
        mentionId: id,
        label: eventLabel(draft.title, moment),
        color: colorOf(calendarId),
      };
      details.set(id, {
        view: { label: created.label, missing: false, color: created.color },
        day: draft.startDay,
        stale: false,
      });
      commitOperations(store, createEventOperations(draft, calendars, id, Date.now()))
        .then(() => setCalendarHidden(store, calendarId, false))
        .catch((failure: unknown) => {
          details.delete(id);
          showToast({ message: t("calendar.eventNotSavedReason", { reason: String(failure) }) });
        })
        .finally(() => calendarRanges.invalidate());
      return created;
    },
  };
}

/**
 * @name installEventMentions
 * @description Lets notes and journal entries mention, create and open
 * calendar events.
 * @example installEventMentions(store)
 */
export function installEventMentions(store: RendererStore): void {
  provideEventMentionSource(createEventMentionSource(store));
}
