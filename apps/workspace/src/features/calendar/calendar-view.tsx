import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import {
  JournalGoToDateHost,
  MonthView,
  PageView,
  StreamView,
  type JournalViewProps,
} from "@/features/journal/bodies";
import { useToday } from "@/shared/format/use-today";
import { useCalendarLocation } from "./navigation";
import { CalendarToolbar } from "./toolbar";

type Props = {
  store: RendererStore;
  compact: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenCommandPalette?: () => void;
};

function WeekBody() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[13px] text-theme-secondary">
      The week grid comes with events. Day, Month and Agenda already show your journal.
    </div>
  );
}

const BODIES: Record<Exclude<CalendarViewName, "week">, ComponentType<JournalViewProps>> = {
  day: PageView,
  month: MonthView,
  agenda: StreamView,
};

/**
 * @name shownCalendarView
 * @description The view the calendar renders: week shows as day on the
 * compact shell without rewriting the hash.
 * @example shownCalendarView("week", true) // "day"
 */
export function shownCalendarView(view: CalendarViewName, compact: boolean): CalendarViewName {
  return compact && view === "week" ? "day" : view;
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
  const bodyRef = useRef<HTMLDivElement>(null);

  const lastFocused = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const previous = lastFocused.current;
    if (previous !== null && !previous.isConnected) {
      bodyRef.current?.focus();
    }
  }, [view]);

  const Body = view === "week" ? null : BODIES[view];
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
        onSlot={setSlot}
      />
      <div ref={bodyRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        {Body === null ? (
          <WeekBody />
        ) : (
          <Body key={view} store={store} selected={location.date} headerSlot={slot} />
        )}
      </div>
      <JournalGoToDateHost selectedKey={location.date} />
    </main>
  );
}
