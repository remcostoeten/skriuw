import { useMemo } from "react";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { formatClock, occurrencesOfDay } from "@skriuw/renderer-core/calendar/layout";
import { formatDayHeading, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { cn } from "@/shared/styling/class-names";
import { dotClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import type { CalendarActions } from "./week-grid";

const PLAIN_DATE = new Intl.DateTimeFormat("en", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

type Props = CalendarActions & {
  date: DateKey;
  today: DateKey;
  days?: number;
  selectedKey: string | null;
};

export function AgendaList({ date, today, days = 56, selectedKey, onOpen, onCreate }: Props) {
  const end = shiftDay(date, days);
  const occurrences = useCalendarOccurrences(date, end);
  const calendars = useRangeCalendars();
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const zone = deviceZone();
  const groups = useMemo(() => {
    const found: {
      day: DateKey;
      rows: { key: string; occurrence: (typeof occurrences)[number]; label: string }[];
    }[] = [];
    for (let day = date; day < end; day = shiftDay(day, 1)) {
      const touching = occurrences.filter((occurrence) => {
        const [first, last] = occurrenceDays(occurrence, zone);
        return first <= day && last >= day;
      });
      if (touching.length === 0) continue;
      const { allDay, timed } = occurrencesOfDay(touching, day, zone);
      found.push({
        day,
        rows: [
          ...allDay.map((occurrence) => ({ key: occurrence.key, occurrence, label: "All day" })),
          ...[...timed]
            .sort((left, right) => left.startMinute - right.startMinute)
            .map((placed) => ({
              key: placed.occurrence.key,
              occurrence: placed.occurrence,
              label: `${formatClock(placed.startMinute)}–${formatClock(placed.endMinute)}`,
            })),
        ],
      });
    }
    return found;
  }, [date, end, occurrences, zone]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {groups.length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-6 text-[13px] text-theme-secondary">
          <span>
            {days === 1
              ? "Nothing planned on this day."
              : `Nothing planned in the next ${Math.round(days / 7)} weeks.`}
          </span>
          <button
            type="button"
            onClick={() => onCreate(date, 9)}
            className="cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-1 text-[12px] text-foreground hover:bg-theme-hover"
          >
            New event
          </button>
        </div>
      ) : null}
      {groups.map((group) => (
        <section key={group.day} className="mb-3 max-w-[44rem]">
          {days === 1 ? null : (
            <h3 className="mb-1 flex items-baseline gap-2 text-[12.5px] font-[560] text-foreground">
              <span className={cn(group.day === today && "text-accent-ink")}>
                {formatDayHeading(group.day, today)}
              </span>
              <span className="font-normal text-theme-secondary">
                {PLAIN_DATE.format(new Date(`${group.day}T12:00:00`))}
              </span>
            </h3>
          )}
          <ul className="m-0 list-none p-0">
            {group.rows.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  onClick={() => onOpen(row.occurrence)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] hover:bg-theme-hover",
                    selectedKey === row.occurrence.key && "bg-theme-active",
                  )}
                >
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      dotClass(colors.get(row.occurrence.calendarId)),
                    )}
                  />
                  <span className="w-24 shrink-0 tabular-nums text-theme-secondary">
                    {row.label}
                  </span>
                  <span className="truncate text-foreground">
                    {row.occurrence.title || "Untitled event"}
                  </span>
                  {row.occurrence.location ? (
                    <span className="truncate text-theme-secondary">{row.occurrence.location}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
