import { useSyncExternalStore } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  calendarHash,
  canonicalCalendarHash,
  parseCalendarHash,
  stepCalendarDate,
  type CalendarLocation,
  type CalendarViewName,
} from "@skriuw/renderer-core/calendar/route";
import {
  shiftDay,
  shiftMonthKeepingDay,
  shiftYearKeepingDay,
  todayKey,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import { journalDayHash } from "@skriuw/renderer-core/route/app-route";
import {
  journalViewMode,
  setJournalViewMode,
  type JournalViewMode,
} from "@/features/journal/view-mode";
import { calendarLastView } from "@/features/settings/settings-model";
import { replaceRouteHash } from "@/shared/routing/app-route";
import { updateSettings } from "@/store/settings";

export type CalendarStep = "view" | "day" | "week" | "month" | "year";

function readHash(): string {
  return window.location.hash;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/**
 * @name currentCalendarLocation
 * @description The view, date and open event the calendar route shows now.
 * @example const { view, date } = currentCalendarLocation(store);
 */
export function currentCalendarLocation(store: RendererStore): CalendarLocation {
  return (
    parseCalendarHash(readHash(), todayKey(), calendarLastView(store.getState().settings)) ?? {
      view: calendarLastView(store.getState().settings),
      date: todayKey(),
      event: null,
    }
  );
}

/**
 * @name useCalendarLocation
 * @description The calendar location of the current hash, read on every hash change.
 * @example const location = useCalendarLocation(store, today);
 */
export function useCalendarLocation(store: RendererStore, today: DateKey): CalendarLocation {
  const hash = useSyncExternalStore(subscribe, readHash, () => "");
  const lastView = calendarLastView(store.getState().settings);
  return parseCalendarHash(hash, today, lastView) ?? { view: lastView, date: today, event: null };
}

function rememberView(store: RendererStore, view: CalendarViewName): void {
  const settings = store.getState().settings;
  if (settings["calendarLastView"] === view) {
    return;
  }
  updateSettings(store, { ...settings, calendarLastView: view });
}

/**
 * @name openCalendarView
 * @description Switches the view on the shown date. One history entry per view change.
 * @example openCalendarView(store, "month");
 */
export function openCalendarView(store: RendererStore, view: CalendarViewName): void {
  const location = currentCalendarLocation(store);
  rememberView(store, view);
  if (location.view === view) {
    return;
  }
  window.location.hash = calendarHash(view, location.date);
}

/**
 * @name openCalendarDate
 * @description Shows a date in the current view without adding a history entry.
 * @example openCalendarDate(store, "2026-11-30");
 */
export function openCalendarDate(store: RendererStore, date: DateKey): void {
  replaceRouteHash(calendarHash(currentCalendarLocation(store).view, date));
}

function stepped(view: CalendarViewName, date: DateKey, unit: CalendarStep, direction: 1 | -1) {
  switch (unit) {
    case "view":
      return stepCalendarDate(view, date, direction);
    case "day":
      return shiftDay(date, direction);
    case "week":
      return shiftDay(date, 7 * direction);
    case "month":
      return shiftMonthKeepingDay(date, direction);
    case "year":
      return shiftYearKeepingDay(date, direction);
  }
}

/**
 * @name stepCalendar
 * @description Moves the shown date by the view's step or a fixed unit, replacing the history entry.
 * @example stepCalendar(store, "view", 1);
 */
export function stepCalendar(store: RendererStore, unit: CalendarStep, direction: 1 | -1): void {
  const location = currentCalendarLocation(store);
  openCalendarDate(store, stepped(location.view, location.date, unit, direction));
}

/**
 * @name openCalendarToday
 * @description Shows today in the current view, replacing the history entry.
 * @example openCalendarToday(store);
 */
export function openCalendarToday(store: RendererStore): void {
  openCalendarDate(store, todayKey());
}

/**
 * @name openCalendarDay
 * @description Opens the day view on a date as a new history entry.
 * @example openCalendarDay(store, "2026-11-30");
 */
export function openCalendarDay(store: RendererStore, date: DateKey): void {
  rememberView(store, "day");
  window.location.hash = calendarHash("day", date);
}

/**
 * @name openJournalView
 * @description Opens a journal view on the date the calendar shows. Page is the
 * calendar's day view; Stream and Month live on the journal route.
 * @example openJournalView(store, "stream");
 */
export function openJournalView(store: RendererStore, mode: JournalViewMode): void {
  if (mode === "page") {
    openCalendarView(store, "day");
    return;
  }
  window.location.hash = journalDayHash(currentCalendarLocation(store).date);
  setJournalViewMode(mode);
}

/**
 * @name canonicalizeCalendarRoute
 * @description Replaces the hash with the one the preview setting and the journal
 * view call for. Showing the calendar sets the journal view back to Page, so
 * journal links followed from it open the day view.
 * @example canonicalizeCalendarRoute(store, true);
 */
export function canonicalizeCalendarRoute(store: RendererStore, preview: boolean): void {
  const today = todayKey();
  const lastView = calendarLastView(store.getState().settings);
  if (preview && parseCalendarHash(readHash(), today, lastView) !== null) {
    setJournalViewMode("page");
  }
  const next = canonicalCalendarHash(
    readHash(),
    preview,
    today,
    lastView,
    journalViewMode() !== "page",
  );
  if (next !== null) {
    replaceRouteHash(next);
  }
}
