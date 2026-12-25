import { todayKey } from "@skriuw/renderer-core/journal/dates";
import { selectJournalEntries } from "@skriuw/renderer-core/journal/entries";
import { buildReviewMarkdown, type ReviewPeriod } from "@skriuw/renderer-core/journal/review";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { createNoteFromTemplate } from "@/features/templates/create-note";
import { showToast } from "@/shared/ui/toast";
import { shortcutDefinition } from "@/commands/bindings";
import { onRoute, type AppCommand } from "@/commands/registry";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
} from "@/shared/icons/static";
import {
  openJournalDayOffset,
  openJournalMonthOffset,
  openJournalToday,
  openJournalYearOffset,
  requestJournalGoToDate,
  requestJournalSearchFocus,
} from "./navigation";
import {
  JOURNAL_VIEW_MODES,
  journalViewMode,
  nextJournalViewMode,
  setJournalViewMode,
  type JournalViewMode,
} from "./view-mode";

const onJournalRoute = onRoute("journal");

const VIEW_LABELS: Record<JournalViewMode, string> = {
  page: "Journal page",
  stream: "Journal stream",
  month: "Journal month",
};

async function createReview(store: RendererStore, period: ReviewPeriod): Promise<void> {
  const state = store.getState();
  const markdown = buildReviewMarkdown({
    period,
    today: todayKey(),
    entries: selectJournalEntries(state),
    tasks: [...state.tasks.values()],
  });
  const template = {
    id: "review",
    name: "Review",
    description: "",
    propertyTemplateId: null,
    buildMarkdown: () => markdown,
  };
  await createNoteFromTemplate(store, template, null);
  window.location.hash = appRouteHash("notes");
}

export function journalCommands(store: RendererStore): AppCommand[] {
  return [
    ...(["week", "month"] as const).map((period): AppCommand => ({
      id: `journal-review-${period}`,
      label: period === "week" ? "Create weekly review" : "Create monthly review",
      group: "Journal",
      keywords: ["journal", "review", "summary", "reflection", period],
      icon: <CalendarDaysIcon size={15} />,
      run: () => {
        createReview(store, period).catch((error: unknown) =>
          showToast({ message: error instanceof Error ? error.message : String(error) }),
        );
      },
    })),
    ...JOURNAL_VIEW_MODES.map((mode): AppCommand => ({
      id: `journal-view-${mode}`,
      label: VIEW_LABELS[mode],
      group: "Journal",
      keywords: ["journal", "view", "layout"],
      icon: <CalendarDaysIcon size={15} />,
      enabled: onJournalRoute,
      run: () => setJournalViewMode(mode),
    })),
    {
      id: "journal-next-view",
      label: "Next journal view",
      group: "Journal",
      keywords: ["journal", "view", "switch", "page", "stream", "month"],
      icon: <CalendarDaysIcon size={15} />,
      shortcut: "journalNextView",
      enabled: onJournalRoute,
      run: () => setJournalViewMode(nextJournalViewMode(journalViewMode())),
    },
    {
      id: "journal-focus-search",
      label: "Search journal entries",
      group: "Journal",
      keywords: ["journal", "search", "find", "entry"],
      icon: <SearchIcon size={15} />,
      shortcut: "journalFocusSearch",
      hint: shortcutDefinition("journalFocusSearch").description,
      enabled: onJournalRoute,
      run: requestJournalSearchFocus,
    },
    {
      id: "journal-today",
      label: "Go to today's entry",
      group: "Journal",
      keywords: ["journal", "today", "now"],
      icon: <CalendarDaysIcon size={15} />,
      shortcut: "journalToday",
      enabled: onJournalRoute,
      run: openJournalToday,
    },
    {
      id: "journal-previous-day",
      label: "Previous day",
      group: "Journal",
      keywords: ["journal", "yesterday", "back", "day"],
      icon: <ChevronLeftIcon size={15} />,
      shortcut: "journalPreviousDay",
      enabled: onJournalRoute,
      run: () => openJournalDayOffset(-1),
    },
    {
      id: "journal-next-day",
      label: "Next day",
      group: "Journal",
      keywords: ["journal", "tomorrow", "forward", "day"],
      icon: <ChevronRightIcon size={15} />,
      shortcut: "journalNextDay",
      enabled: onJournalRoute,
      run: () => openJournalDayOffset(1),
    },
    {
      id: "journal-previous-week",
      label: "Previous week",
      group: "Journal",
      keywords: ["journal", "week", "back"],
      icon: <ChevronLeftIcon size={15} />,
      shortcut: "journalPreviousWeek",
      enabled: onJournalRoute,
      run: () => openJournalDayOffset(-7),
    },
    {
      id: "journal-next-week",
      label: "Next week",
      group: "Journal",
      keywords: ["journal", "week", "forward"],
      icon: <ChevronRightIcon size={15} />,
      shortcut: "journalNextWeek",
      enabled: onJournalRoute,
      run: () => openJournalDayOffset(7),
    },
    {
      id: "journal-previous-month",
      label: "Previous month",
      group: "Journal",
      keywords: ["journal", "month", "back"],
      icon: <ChevronLeftIcon size={15} />,
      shortcut: "journalPreviousMonth",
      enabled: onJournalRoute,
      run: () => openJournalMonthOffset(-1),
    },
    {
      id: "journal-next-month",
      label: "Next month",
      group: "Journal",
      keywords: ["journal", "month", "forward"],
      icon: <ChevronRightIcon size={15} />,
      shortcut: "journalNextMonth",
      enabled: onJournalRoute,
      run: () => openJournalMonthOffset(1),
    },
    {
      id: "journal-previous-year",
      label: "Previous year",
      group: "Journal",
      keywords: ["journal", "year", "back"],
      icon: <ChevronLeftIcon size={15} />,
      shortcut: "journalPreviousYear",
      enabled: onJournalRoute,
      run: () => openJournalYearOffset(-1),
    },
    {
      id: "journal-next-year",
      label: "Next year",
      group: "Journal",
      keywords: ["journal", "year", "forward"],
      icon: <ChevronRightIcon size={15} />,
      shortcut: "journalNextYear",
      enabled: onJournalRoute,
      run: () => openJournalYearOffset(1),
    },
    {
      id: "journal-go-to-date",
      label: "Go to date…",
      group: "Journal",
      keywords: ["journal", "date", "jump", "calendar", "day", "month", "year"],
      icon: <CalendarDaysIcon size={15} />,
      shortcut: "journalGoToDate",
      enabled: onJournalRoute,
      run: requestJournalGoToDate,
    },
  ];
}
