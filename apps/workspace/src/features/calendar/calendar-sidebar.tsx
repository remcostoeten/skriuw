import { useEffect, useMemo, useState } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { monthOfKey, sameMonth, type MonthKey } from "@skriuw/renderer-core/journal/dates";
import { useEntries, useTotals } from "@/features/journal/bodies";
import { JournalCalendar } from "@/features/journal/calendar";
import { useToday } from "@/shared/format/use-today";
import { CalendarList } from "./calendar-list";
import { openCalendarDate, useCalendarLocation } from "./navigation";

type Props = {
  store: RendererStore;
};

/**
 * The calendar's own sidebar: a mini month that moves the shown date. The
 * sections for upcoming events and calendars join it with events.
 */
export function CalendarSidebar({ store }: Props) {
  const today = useToday();
  const location = useCalendarLocation(store, today);
  const [month, setMonth] = useState<MonthKey>(() => monthOfKey(location.date));
  const { entries, byDate } = useEntries(store);
  const totals = useTotals(store, entries);
  const entryDates = useMemo(() => new Set(byDate.keys()), [byDate]);

  useEffect(() => {
    const shown = monthOfKey(location.date);
    setMonth((current) => (sameMonth(current, shown) ? current : shown));
  }, [location.date]);

  return (
    <aside
      aria-label="Calendar sidebar"
      className="flex h-full min-h-0 flex-col overflow-y-auto bg-sidebar text-sidebar-foreground"
    >
      <section className="border-t border-sidebar-border p-3 first:border-t-0">
        <JournalCalendar
          month={month}
          selected={location.date}
          entryDates={entryDates}
          goalDates={totals.metDates}
          onSelectDay={(key) => openCalendarDate(store, key)}
          onMonthChange={setMonth}
        />
      </section>
      <CalendarList store={store} />
    </aside>
  );
}
