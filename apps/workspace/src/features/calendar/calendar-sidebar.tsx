import { memo, useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  isDateKey,
  monthOfKey,
  sameMonth,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";
import { sameJournalEntries, selectJournalEntries } from "@skriuw/renderer-core/journal/entries";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { useTotals } from "@/features/journal/bodies";
import { JournalCalendar } from "@/features/journal/calendar";
import { listDate } from "@/shared/i18n/dates";
import { useT } from "@/shared/i18n/use-t";
import { useToday } from "@/shared/format/use-today";
import { CalendarDaysIcon, CalendarIcon, ClockIcon, PlusIcon } from "@/shared/icons/static";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { CalendarList } from "./calendar-list";
import {
  openCalendarDate,
  openCalendarDay,
  openCalendarToday,
  openJournalView,
  useCalendarLocation,
} from "./navigation";
import { requestCalendarPanel } from "./panel-controller";

type Props = {
  store: RendererStore;
};

const JOURNAL_VIEWS = [
  { mode: "stream", label: "journal.streamCommand" },
  { mode: "month", label: "journal.monthCommand" },
] as const;

/**
 * The calendar's own sidebar: a mini month that moves the shown date, plus
 * the calendars list with context menus for creating events and managing calendars.
 */
export const CalendarSidebar = memo(function CalendarSidebar({ store }: Props) {
  const t = useT();
  const today = useToday();
  const location = useCalendarLocation(store, today);
  const [month, setMonth] = useState<MonthKey>(() => monthOfKey(location.date));
  const [menuDay, setMenuDay] = useState<DateKey | null>(null);
  const entries = useRendererSelector(store, selectJournalEntries, sameJournalEntries);
  const totals = useTotals(store, entries);
  const entryDates = useMemo(() => new Set(entries.map((entry) => entry.dateKey)), [entries]);

  useEffect(() => {
    const shown = monthOfKey(location.date);
    setMonth((current) => (sameMonth(current, shown) ? current : shown));
  }, [location.date]);

  const handleSelectDay = useCallback((key: DateKey) => openCalendarDate(store, key), [store]);

  function handleMiniMonthContextMenu(event: MouseEvent<HTMLElement>): void {
    const key =
      (event.target as HTMLElement).closest<HTMLElement>("[data-date-key]")?.dataset.dateKey ??
      null;
    setMenuDay(key !== null && isDateKey(key) ? key : null);
  }

  return (
    <aside
      aria-label={t("calendar.calendarSidebar")}
      className="flex h-full min-h-0 flex-col overflow-y-auto bg-sidebar text-sidebar-foreground"
    >
      <ContextMenu
        onOpenChange={(open) => {
          if (!open) setMenuDay(null);
        }}
      >
        <ContextMenuTrigger asChild>
          <section
            onContextMenu={handleMiniMonthContextMenu}
            className="border-t border-sidebar-border p-3 first:border-t-0"
          >
            <JournalCalendar
              month={month}
              selected={location.date}
              entryDates={entryDates}
              goalDates={totals.metDates}
              onSelectDay={handleSelectDay}
              onMonthChange={setMonth}
            />
          </section>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-52">
          {menuDay !== null ? (
            <>
              <ContextMenuLabel>{listDate(menuDay)}</ContextMenuLabel>
              <ContextMenuItem
                onClick={() => {
                  openCalendarDate(store, menuDay);
                  requestCalendarPanel({
                    kind: "new",
                    day: menuDay,
                    hour: 9,
                    startMinute: 9 * 60,
                    endMinute: 10 * 60,
                  });
                }}
                className="gap-2"
              >
                <PlusIcon className="h-4 w-4" />
                {t("calendar.newEvent")}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => {
                  openCalendarDate(store, menuDay);
                  requestCalendarPanel({ kind: "new", day: menuDay, hour: null, allDay: true });
                }}
                className="gap-2"
              >
                <CalendarDaysIcon className="h-4 w-4" />
                {t("calendar.newAllDayEvent")}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => openCalendarDay(store, menuDay)} className="gap-2">
                <CalendarIcon className="h-4 w-4" />
                {t("calendar.openDayView")}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          ) : null}
          <ContextMenuItem onClick={() => openCalendarToday(store)} className="gap-2">
            <ClockIcon className="h-4 w-4" />
            {t("calendar.goToToday")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <div className="flex flex-col border-t border-sidebar-border p-2">
        {JOURNAL_VIEWS.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            className="flex h-8 shrink-0 cursor-pointer items-center rounded-md border-0 bg-transparent px-2 text-left text-[13px] text-sidebar-foreground/75 transition-colors duration-150 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-foreground focus-visible:outline-none pointer-coarse:h-11"
            onClick={() => openJournalView(store, mode)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <CalendarList store={store} />
    </aside>
  );
});
