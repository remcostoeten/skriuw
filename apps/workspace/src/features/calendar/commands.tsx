import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { resolveAppRoute } from "@skriuw/renderer-core/route/app-route";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import { onRoute, type AppCommand, type CommandPredicate } from "@/commands/registry";
import type { ShortcutActionId } from "@/commands/definitions";
import { sequenceKeyPending } from "@/commands/sequence-pending";
import { journalCommands } from "@/features/journal/commands";
import { t } from "@/shared/i18n/translate";
import { JOURNAL_VIEW_MODES, nextJournalViewMode } from "@/features/journal/view-mode";
import { CalendarDaysIcon } from "@/shared/icons/static";
import {
  openCalendarToday,
  openCalendarView,
  openJournalView,
  stepCalendar,
  type CalendarStep,
} from "./navigation";

const onCalendarRoute = onRoute("calendar");
const onJournalOrCalendar: CommandPredicate = (_state, ui) =>
  ui.route === "journal" || ui.route === "calendar";

const VIEW_COMMANDS: readonly {
  view: CalendarViewName;
  label: string;
  shortcut: ShortcutActionId;
}[] = [
  {
    view: "day",
    get label() {
      return t("calendar.dayViewLabel");
    },
    shortcut: "calendarDayView",
  },
  {
    view: "week",
    get label() {
      return t("calendar.weekViewLabel");
    },
    shortcut: "calendarWeekView",
  },
  {
    view: "month",
    get label() {
      return t("calendar.monthViewLabel");
    },
    shortcut: "calendarMonthView",
  },
  {
    view: "agenda",
    get label() {
      return t("calendar.agendaViewLabel");
    },
    shortcut: "calendarAgendaView",
  },
];

const STEPS: Record<string, { unit: CalendarStep; direction: 1 | -1 }> = {
  "journal-previous-day": { unit: "view", direction: -1 },
  "journal-next-day": { unit: "view", direction: 1 },
  "journal-previous-week": { unit: "week", direction: -1 },
  "journal-next-week": { unit: "week", direction: 1 },
  "journal-previous-month": { unit: "month", direction: -1 },
  "journal-next-month": { unit: "month", direction: 1 },
  "journal-previous-year": { unit: "year", direction: -1 },
  "journal-next-year": { unit: "year", direction: 1 },
};

const SHARED = new Set(["journal-focus-search", "journal-go-to-date"]);

function onCalendar(): boolean {
  return resolveAppRoute(window.location.hash) === "calendar";
}

function calendarAware(store: RendererStore, command: AppCommand): AppCommand {
  const step = STEPS[command.id];
  if (step) {
    return {
      ...command,
      enabled: onJournalOrCalendar,
      run: () => (onCalendar() ? stepCalendar(store, step.unit, step.direction) : command.run()),
    };
  }
  if (command.id === "journal-today") {
    return {
      ...command,
      enabled: onJournalOrCalendar,
      run: () => (onCalendar() ? openCalendarToday(store) : command.run()),
    };
  }
  const journalView =
    command.id === "journal-next-view"
      ? nextJournalViewMode("page")
      : JOURNAL_VIEW_MODES.find((mode) => command.id === `journal-view-${mode}`);
  if (journalView) {
    return {
      ...command,
      enabled: onJournalOrCalendar,
      run: () => (onCalendar() ? openJournalView(store, journalView) : command.run()),
    };
  }
  if (SHARED.has(command.id)) {
    return { ...command, enabled: onJournalOrCalendar };
  }
  return command;
}

/**
 * @name calendarCommands
 * @description The journal commands, with day stepping and view switching that
 * work from the calendar route, and the four calendar view commands.
 * @example createCommandRegistry([...calendarCommands(store)]);
 */
export function calendarCommands(store: RendererStore): AppCommand[] {
  return [
    ...journalCommands(store).map((command) => calendarAware(store, command)),
    ...VIEW_COMMANDS.map(({ view, label, shortcut }): AppCommand => ({
      id: `calendar-view-${view}`,
      label,
      group: "Calendar",
      keywords: ["calendar", "view", view],
      icon: <CalendarDaysIcon size={15} />,
      shortcut,
      enabled: onCalendarRoute,
      run: () => {
        if (!sequenceKeyPending()) openCalendarView(store, view);
      },
    })),
  ];
}
