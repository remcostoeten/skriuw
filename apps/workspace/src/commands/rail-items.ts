import { t } from "@/shared/i18n/translate";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";

export type RailItemActionId =
  | "goToNotes"
  | "goToJournal"
  | "goToTasks"
  | "goToTags"
  | "goToPeople"
  | "goToTrash";

export type RailItem = {
  actionId: RailItemActionId;
  route: AppRoute;
  label: string;
  /** Where the icon sits in the rail: the scrollable group or the pinned utility row. */
  section: "primary" | "utility";
};

/**
 * Sidebar icon rail destinations, top to bottom. The single source for the
 * rendered rail (`app.tsx`) and its numbered `mod+shift+<n>` shortcuts.
 */
export const RAIL_ITEMS: readonly RailItem[] = [
  {
    actionId: "goToNotes",
    route: "notes",
    get label() {
      return t("navigation.notes");
    },
    section: "primary",
  },
  {
    actionId: "goToJournal",
    route: "journal",
    get label() {
      return t("navigation.journal");
    },
    section: "primary",
  },
  {
    actionId: "goToTasks",
    route: "tasks",
    get label() {
      return t("navigation.tasks");
    },
    section: "primary",
  },
  {
    actionId: "goToTags",
    route: "tags",
    get label() {
      return t("navigation.tags");
    },
    section: "primary",
  },
  {
    actionId: "goToPeople",
    route: "people",
    get label() {
      return t("navigation.people");
    },
    section: "primary",
  },
  {
    actionId: "goToTrash",
    route: "trash",
    get label() {
      return t("navigation.trash");
    },
    section: "utility",
  },
];

/** The `g then t then <n>` combo string for a rail item's 1-based position. */
export function railSequenceKeys(position: number): string {
  return `g then t then ${position}`;
}

/** The `mod+shift+<n>` combo string for a rail item's 1-based position. */
export function railModShiftKeys(position: number): string {
  return `mod+shift+${position}`;
}

/**
 * @name railItemFor
 * @description The rail item as shown: with the calendar preview on, Journal
 * becomes Calendar on the calendar route. The item keeps its action id, so its
 * position, shortcut and stored overrides do not change.
 * @example RAIL_ITEMS.map((item) => railItemFor(item, showsCalendar(settings)))
 */
export function railItemFor(item: RailItem, calendar: boolean): RailItem {
  if (calendar && item.actionId === "goToJournal") {
    return { ...item, route: "calendar", label: t("navigation.calendar") };
  }
  return item;
}

/**
 * @name railItemActive
 * @description Whether a shown rail item is the current route. The Journal
 * item also answers to the journal route while its calendar alias settles.
 * @example railItemActive(railItemFor(item, true), "journal") // true for goToJournal
 */
export function railItemActive(item: RailItem, route: AppRoute): boolean {
  return route === item.route || (item.actionId === "goToJournal" && route === "journal");
}
