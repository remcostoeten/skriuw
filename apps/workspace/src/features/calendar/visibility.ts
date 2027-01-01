import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { calendarHiddenIds } from "@/features/settings/settings-model";
import { updateSettings } from "@/store/settings";

const NONE: ReadonlySet<string> = new Set();

/**
 * @name selectHiddenCalendars
 * @description The stored ids of the hidden calendars as a set.
 * @example const hidden = selectHiddenCalendars(store.getState());
 */
export function selectHiddenCalendars(state: RendererState): ReadonlySet<string> {
  const ids = calendarHiddenIds(state.settings);
  return ids.length === 0 ? NONE : new Set(ids);
}

/**
 * @name sameHiddenCalendars
 * @description Whether two sets hide the same calendars, so an unrelated
 * settings change keeps the earlier set.
 * @example store.createBinding(selectHiddenCalendars, sameHiddenCalendars);
 */
export function sameHiddenCalendars(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  return left === right || (left.size === right.size && [...left].every((id) => right.has(id)));
}

/**
 * @name useHiddenCalendars
 * @description The ids of the calendars whose events the calendar views leave out.
 * @example const hidden = useHiddenCalendars(store);
 */
export function useHiddenCalendars(store: RendererStore): ReadonlySet<string> {
  return useRendererSelector(store, selectHiddenCalendars, sameHiddenCalendars);
}

/**
 * @name setCalendarHidden
 * @description Hides a calendar's events from the calendar views, or shows them again.
 * @example setCalendarHidden(store, calendar.id, true);
 */
export function setCalendarHidden(store: RendererStore, id: string, hidden: boolean): void {
  const settings = store.getState().settings;
  const ids = calendarHiddenIds(settings);
  if (ids.includes(id) === hidden) return;
  updateSettings(store, {
    ...settings,
    calendarHiddenIds: hidden ? [...ids, id] : ids.filter((other) => other !== id),
  });
}

/**
 * @name setHiddenCalendars
 * @description Hides exactly the given calendars from the calendar views.
 * @example setHiddenCalendars(store, []);
 */
export function setHiddenCalendars(store: RendererStore, ids: readonly string[]): void {
  const settings = store.getState().settings;
  if (sameHiddenCalendars(new Set(calendarHiddenIds(settings)), new Set(ids))) return;
  updateSettings(store, { ...settings, calendarHiddenIds: [...ids] });
}

/**
 * @name visibleOccurrences
 * @description The occurrences outside the hidden calendars. Returns the same
 * array when none of them is hidden.
 * @example visibleOccurrences(calendarRanges.occurrences(from, to), hidden)
 */
export function visibleOccurrences(
  occurrences: readonly EventOccurrence[],
  hidden: ReadonlySet<string>,
): readonly EventOccurrence[] {
  if (hidden.size === 0) return occurrences;
  const shown = occurrences.filter((occurrence) => !hidden.has(occurrence.calendarId));
  return shown.length === occurrences.length ? occurrences : shown;
}
