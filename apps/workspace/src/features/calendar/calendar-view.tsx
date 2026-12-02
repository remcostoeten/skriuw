import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import { shiftDay, weekStart, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { JournalGoToDateHost, PageView, useEntries } from "@/features/journal/bodies";
import { useToday } from "@/shared/format/use-today";
import { AgendaList } from "./agenda-list";
import { EventPanel, type PanelTarget } from "./event-panel";
import { MonthGrid } from "./month-grid";
import { openCalendarDay, useCalendarLocation } from "./navigation";
import { CalendarToolbar } from "./toolbar";
import { WeekGrid, type CalendarActions } from "./week-grid";

type Props = {
  store: RendererStore;
  compact: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenCommandPalette?: () => void;
};

/**
 * @name shownCalendarView
 * @description The view the calendar renders: week shows as day on the
 * compact shell without rewriting the hash.
 * @example shownCalendarView("week", true)
 */
export function shownCalendarView(view: CalendarViewName, compact: boolean): CalendarViewName {
  return compact && view === "week" ? "day" : view;
}

function weekDays(date: DateKey): DateKey[] {
  const first = weekStart(date);
  return Array.from({ length: 7 }, (_, offset) => shiftDay(first, offset));
}

export function CalendarView({
  store,
  compact,
  sidebarOpen,
  onToggleSidebar,
  onOpenCommandPalette,
}: Props) {
  const today = useToday();
  const location = useCalendarLocation(store, today);
  const view = shownCalendarView(location.view, compact);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<Element | null>(null);
  const { byDate } = useEntries(store);
  const entryDates = useMemo(() => new Set(byDate.keys()), [byDate]);
  const week = useMemo(() => weekDays(location.date), [location.date]);

  useLayoutEffect(() => {
    const previous = lastFocused.current;
    if (previous !== null && !previous.isConnected) {
      bodyRef.current?.focus();
    }
  }, [view]);

  const selectedKey = panel?.kind === "occurrence" ? panel.occurrence.key : null;
  const actions: CalendarActions = {
    onOpen: (occurrence) => setPanel({ kind: "occurrence", occurrence }),
    onCreate: (day, hour) => setPanel({ kind: "new", day, hour }),
  };

  function body() {
    switch (view) {
      case "week":
        return <WeekGrid days={week} today={today} selectedKey={selectedKey} {...actions} />;
      case "month":
        return (
          <MonthGrid
            date={location.date}
            today={today}
            entryDates={entryDates}
            onOpenDay={(day) => openCalendarDay(store, day)}
            {...actions}
          />
        );
      case "agenda":
        return (
          <AgendaList date={location.date} today={today} selectedKey={selectedKey} {...actions} />
        );
      case "day":
        return compact ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border">
              <AgendaList
                date={location.date}
                today={today}
                days={1}
                selectedKey={selectedKey}
                {...actions}
              />
            </div>
            <PageView store={store} selected={location.date} headerSlot={slot} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <PageView store={store} selected={location.date} headerSlot={slot} />
            </div>
            <div className="flex w-[17rem] shrink-0 flex-col border-l border-border">
              <WeekGrid
                days={[location.date]}
                today={today}
                selectedKey={selectedKey}
                showHeader={false}
                {...actions}
              />
            </div>
          </div>
        );
    }
  }

  return (
    <main
      aria-label="Calendar"
      tabIndex={-1}
      onFocus={(event) => {
        lastFocused.current = event.target;
      }}
      className="col-[3] flex min-h-0 min-w-0 flex-col overflow-hidden bg-theme-editor outline-none"
    >
      <CalendarToolbar
        store={store}
        view={view}
        date={location.date}
        compact={compact}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={onToggleSidebar}
        onOpenCommandPalette={onOpenCommandPalette}
        onNewEvent={() => actions.onCreate(location.date, view === "month" ? null : 9)}
        onSlot={setSlot}
      />
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={bodyRef}
          tabIndex={-1}
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          {body()}
        </div>
        {panel ? (
          <EventPanel
            key={panel.kind === "new" ? `new-${panel.day}-${panel.hour}` : panel.occurrence.key}
            store={store}
            target={panel}
            onClose={() => setPanel(null)}
          />
        ) : null}
      </div>
      <JournalGoToDateHost selectedKey={location.date} />
    </main>
  );
}
