import { memo } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import { calendarStepUnit, calendarTitle } from "@skriuw/renderer-core/calendar/title";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { useShortcutHints } from "@/commands/hints";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
} from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { toolbarIconButtonClass } from "@/shared/ui/toolbar-button";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import { openCalendarToday, openCalendarView, stepCalendar } from "./navigation";

type Props = {
  store: RendererStore;
  view: CalendarViewName;
  date: DateKey;
  compact: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenCommandPalette?: () => void;
  onSlot: (node: HTMLElement | null) => void;
  onNewEvent: () => void;
};

const VIEW_LABELS: Record<CalendarViewName, string> = {
  day: "Day",
  week: "Week",
  month: "Month",
  agenda: "Agenda",
};

const FULL_VIEWS: readonly CalendarViewName[] = ["day", "week", "month", "agenda"];
const COMPACT_VIEWS: readonly CalendarViewName[] = ["day", "agenda", "month"];

const SHORTCUT_IDS = [
  "toggleSidebar",
  "toggleCommandPalette",
  "journalPreviousDay",
  "journalNextDay",
  "journalToday",
  "calendarDayView",
  "calendarWeekView",
  "calendarMonthView",
  "calendarAgendaView",
] as const;

const VIEW_SHORTCUTS = {
  day: "calendarDayView",
  week: "calendarWeekView",
  month: "calendarMonthView",
  agenda: "calendarAgendaView",
} as const;

const viewButton =
  "h-6 cursor-pointer rounded-md border-0 bg-transparent px-2.5 text-[12.5px] text-theme-secondary transition-colors duration-150 hover:text-foreground focus-visible:bg-theme-active focus-visible:text-foreground focus-visible:outline-none aria-pressed:bg-theme-btn-fill aria-pressed:text-foreground pointer-coarse:h-9";

const stepButton =
  "flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2 text-[13px] text-theme-secondary transition-colors duration-150 hover:bg-theme-hover hover:text-foreground focus-visible:bg-theme-active focus-visible:text-foreground focus-visible:outline-none pointer-coarse:h-11 pointer-coarse:min-w-11";

export const CalendarToolbar = memo(function CalendarToolbar({
  store,
  view,
  date,
  compact,
  sidebarOpen,
  onToggleSidebar,
  onOpenCommandPalette,
  onSlot,
  onNewEvent,
}: Props) {
  const hints = useShortcutHints(store, SHORTCUT_IDS);
  const title = calendarTitle(view, date);
  const unit = calendarStepUnit(view);
  const views = compact ? COMPACT_VIEWS : FULL_VIEWS;
  return (
    <div
      data-tauri-drag-region
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-theme-divider px-3",
        compact ? "flex-wrap gap-y-0 py-1" : "h-11",
      )}
    >
      <Tooltip label="Toggle sidebar" side="bottom" shortcut={hints.toggleSidebar}>
        <button
          type="button"
          onClick={onToggleSidebar}
          className={toolbarIconButtonClass}
          aria-label="Toggle sidebar"
          aria-expanded={sidebarOpen}
        >
          <PanelLeftIcon size={16} />
        </button>
      </Tooltip>
      {onOpenCommandPalette && (
        <Tooltip label="Search" side="bottom" shortcut={hints.toggleCommandPalette}>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className={toolbarIconButtonClass}
            aria-label="Search"
          >
            <SearchIcon size={16} />
          </button>
        </Tooltip>
      )}
      <h1
        className={cn(
          "m-0 min-w-0 truncate px-1.5 text-[14px] font-semibold text-foreground",
          compact && "flex-1",
        )}
      >
        {title.main}
        <span className="ml-1.5 font-normal text-theme-secondary">{title.detail}</span>
      </h1>
      <Tooltip label={`Previous ${unit}`} side="bottom" shortcut={hints.journalPreviousDay}>
        <button
          type="button"
          className={stepButton}
          aria-label={`Previous ${unit}`}
          onClick={() => stepCalendar(store, "view", -1)}
        >
          <ChevronLeftIcon size={15} />
        </button>
      </Tooltip>
      <Tooltip label="Go to today" side="bottom" shortcut={hints.journalToday}>
        <button
          type="button"
          className={stepButton}
          aria-label="Go to today"
          onClick={() => openCalendarToday(store)}
        >
          Today
        </button>
      </Tooltip>
      <Tooltip label={`Next ${unit}`} side="bottom" shortcut={hints.journalNextDay}>
        <button
          type="button"
          className={stepButton}
          aria-label={`Next ${unit}`}
          onClick={() => stepCalendar(store, "view", 1)}
        >
          <ChevronRightIcon size={15} />
        </button>
      </Tooltip>
      {compact ? <div aria-hidden className="order-[90] basis-full" /> : null}
      <div
        role="group"
        aria-label="Calendar view"
        className={cn(
          "flex h-7 shrink-0 items-center gap-0.5 rounded-md p-0.5 pointer-coarse:h-10",
          compact ? "order-[91] flex-1" : "ml-1",
        )}
      >
        {views.map((candidate) => (
          <Tooltip
            key={candidate}
            label={`${VIEW_LABELS[candidate]} view`}
            side="bottom"
            shortcut={hints[VIEW_SHORTCUTS[candidate]]}
          >
            <button
              type="button"
              data-compact-control=""
              aria-pressed={candidate === view}
              className={viewButton}
              onClick={() => openCalendarView(store, candidate)}
            >
              {VIEW_LABELS[candidate]}
            </button>
          </Tooltip>
        ))}
      </div>
      <Tooltip label="New event" side="bottom">
        <button
          type="button"
          className={cn(stepButton, compact && "order-[92]")}
          aria-label="New event"
          onClick={onNewEvent}
        >
          <PlusIcon size={15} />
        </button>
      </Tooltip>
      <div
        ref={onSlot}
        data-tauri-drag-region
        className={cn("flex min-w-0 flex-1 items-center justify-end gap-1", compact && "hidden")}
      />
      <WindowControlsSlot className={cn("-mr-3", compact && "order-[89]")} />
    </div>
  );
});
