import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import type { OccurrenceMoveChange } from "@skriuw/renderer-core/calendar/editing";
import { calendarHash, type CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import { shiftDay, weekStart, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { JournalGoToDateHost, PageView } from "@/features/journal/bodies";
import { useToday } from "@/shared/format/use-today";
import { useT } from "@/shared/i18n/use-t";
import { replaceRouteHash } from "@/shared/routing/app-route";
import { AgendaList } from "./agenda-list";
import { CalendarContextMenu } from "./calendar-context-menu";
import { moveOccurrence } from "./event-actions";
import { EventPanel } from "./event-panel";
import { MonthGrid } from "./month-grid";
import { openCalendarDay, useCalendarLocation } from "./navigation";
import {
  panelTargetKey,
  subscribeCalendarPanel,
  type NewEventRequest,
  type PanelTarget,
} from "./panel-controller";
import { calendarRanges } from "./ranges";
import { CalendarToolbar } from "./toolbar";
import { WeekGrid, type CalendarDraftPreview } from "./week-grid";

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

function draftPreviewOf(panel: PanelTarget | null): CalendarDraftPreview | null {
  if (panel?.kind !== "new" || panel.undated === true) return null;
  const allDay =
    panel.allDay === true ||
    (panel.startMinute == null && panel.endMinute == null && panel.hour === null);
  const startMinute = panel.startMinute != null ? panel.startMinute : (panel.hour ?? 9) * 60;
  const endMinute = panel.endMinute != null ? panel.endMinute : Math.min(1440, startMinute + 60);
  return {
    day: panel.day,
    endDay: panel.endDay && panel.endDay >= panel.day ? panel.endDay : panel.day,
    allDay,
    startMinute,
    endMinute,
  };
}

export function CalendarView({
  store,
  compact,
  sidebarOpen,
  onToggleSidebar,
  onOpenCommandPalette,
}: Props) {
  const t = useT();
  const today = useToday();
  const location = useCalendarLocation(store, today);
  const view = shownCalendarView(location.view, compact);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<Element | null>(null);
  const week = useMemo(() => weekDays(location.date), [location.date]);
  const dayList = useMemo(() => [location.date], [location.date]);
  const draftPreview = useMemo(() => draftPreviewOf(panel), [panel]);

  useEffect(() => subscribeCalendarPanel(setPanel), []);

  useEffect(() => {
    const key = location.event;
    if (key === null) return;
    calendarRanges.ensure(location.date, shiftDay(location.date, 1));
    function openLinked(): void {
      const occurrence = key === null ? null : calendarRanges.findOccurrence(key);
      if (occurrence === null) return;
      setPanel({ kind: "occurrence", occurrence });
      replaceRouteHash(calendarHash(location.view, location.date));
    }
    openLinked();
    return calendarRanges.subscribe(openLinked);
  }, [location.event, location.date, location.view]);

  useLayoutEffect(() => {
    const previous = lastFocused.current;
    if (previous !== null && !previous.isConnected) {
      bodyRef.current?.focus();
    }
  }, [view]);

  const selectedKey = panel?.kind === "occurrence" ? panel.occurrence.key : null;

  const onOpen = useCallback((occurrence: EventOccurrence) => {
    setPanel({ kind: "occurrence", occurrence });
  }, []);

  const onCreate = useCallback((request: NewEventRequest) => {
    setPanel({ kind: "new", ...request });
  }, []);

  const onMoveEvent = useCallback(
    (occurrence: EventOccurrence, change: OccurrenceMoveChange) =>
      moveOccurrence(store, calendarRanges.calendars(), occurrence, change),
    [store],
  );

  const onOpenDay = useCallback((day: DateKey) => openCalendarDay(store, day), [store]);

  const onClosePanel = useCallback(() => setPanel(null), []);

  const onEventDeleted = useCallback((occurrenceKey: string) => {
    setPanel((current) =>
      current?.kind === "occurrence" && current.occurrence.key === occurrenceKey ? null : current,
    );
  }, []);

  const onNewEvent = useCallback(() => {
    setPanel(
      view === "month"
        ? { kind: "new", day: location.date, hour: null, allDay: true }
        : {
            kind: "new",
            day: location.date,
            hour: 9,
            startMinute: 9 * 60,
            endMinute: 10 * 60,
            allDay: false,
          },
    );
  }, [location.date, view]);

  function wrapCalendarSurface(content: React.ReactNode) {
    return (
      <CalendarContextMenu
        store={store}
        view={view}
        date={location.date}
        today={today}
        compact={compact}
        onOpenEvent={onOpen}
        onCreateEvent={onCreate}
        onEventDeleted={onEventDeleted}
      >
        {content}
      </CalendarContextMenu>
    );
  }

  function body() {
    switch (view) {
      case "week":
        return wrapCalendarSurface(
          <WeekGrid
            store={store}
            days={week}
            today={today}
            selectedKey={selectedKey}
            draftPreview={draftPreview}
            onOpen={onOpen}
            onCreate={onCreate}
            onMoveEvent={onMoveEvent}
          />,
        );
      case "month":
        return wrapCalendarSurface(
          <MonthGrid
            store={store}
            date={location.date}
            today={today}
            selectedKey={selectedKey}
            draftPreview={draftPreview}
            onOpenDay={onOpenDay}
            onOpen={onOpen}
            onCreate={onCreate}
            onMoveEvent={onMoveEvent}
          />,
        );
      case "agenda":
        return wrapCalendarSurface(
          <AgendaList
            store={store}
            date={location.date}
            today={today}
            selectedKey={selectedKey}
            onOpen={onOpen}
            onCreate={onCreate}
          />,
        );
      case "day":
        return compact ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex max-h-[40%] shrink-0 flex-col overflow-y-auto border-b border-border">
              {wrapCalendarSurface(
                <AgendaList
                  store={store}
                  date={location.date}
                  today={today}
                  days={1}
                  selectedKey={selectedKey}
                  onOpen={onOpen}
                  onCreate={onCreate}
                />,
              )}
            </div>
            <PageView store={store} selected={location.date} headerSlot={slot} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <PageView store={store} selected={location.date} headerSlot={slot} />
            </div>
            <div className="flex w-[17rem] shrink-0 flex-col border-l border-border">
              {wrapCalendarSurface(
                <WeekGrid
                  store={store}
                  days={dayList}
                  today={today}
                  selectedKey={selectedKey}
                  draftPreview={draftPreview}
                  showHeader={false}
                  onOpen={onOpen}
                  onCreate={onCreate}
                  onMoveEvent={onMoveEvent}
                />,
              )}
            </div>
          </div>
        );
    }
  }

  return (
    <main
      aria-label={t("calendar.calendar")}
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
        onNewEvent={onNewEvent}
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
          <div className="flex shrink-0 animate-in fade-in slide-in-from-right-3 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:animate-none max-[899px]:absolute max-[899px]:inset-0 max-[899px]:z-30">
            <EventPanel
              key={panelTargetKey(panel)}
              store={store}
              target={panel}
              onClose={onClosePanel}
            />
          </div>
        ) : null}
      </div>
      <JournalGoToDateHost selectedKey={location.date} />
    </main>
  );
}
