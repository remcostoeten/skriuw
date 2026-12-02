import { useEffect, useMemo, useRef } from "react";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { formatClock, occurrencesOfDay } from "@skriuw/renderer-core/calendar/layout";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { cn } from "@/shared/styling/class-names";
import { chipClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";

export type CalendarActions = {
  onOpen: (occurrence: EventOccurrence) => void;
  onCreate: (day: DateKey, hour: number | null) => void;
};

type Props = CalendarActions & {
  days: readonly DateKey[];
  today: DateKey;
  selectedKey: string | null;
  showHeader?: boolean;
};

const HOUR_PX = 44;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "short" });

function weekdayOf(day: DateKey): string {
  return WEEKDAY.format(new Date(`${day}T12:00:00`));
}

function useNowMinute(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function useColors(): Map<string, string> {
  const calendars = useRangeCalendars();
  return useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
}

export function WeekGrid({ days, today, selectedKey, onOpen, onCreate, showHeader = true }: Props) {
  const first = days[0] ?? today;
  const last = days[days.length - 1] ?? today;
  const occurrences = useCalendarOccurrences(first, shiftDay(last, 1));
  const colors = useColors();
  const zone = deviceZone();
  const scroller = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const columns = useMemo(
    () => days.map((day) => ({ day, ...occurrencesOfDay(occurrences, day, zone) })),
    [days, occurrences, zone],
  );
  const hasAllDay = columns.some((column) => column.allDay.length > 0);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR_PX * 7.5;
  }, []);

  const template = { gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {showHeader ? (
        <div className="grid border-b border-border" style={template}>
          <div />
          {days.map((day) => (
            <button
              key={day}
              type="button"
              onClick={() => onCreate(day, null)}
              aria-label={`New all-day event on ${day}`}
              className="flex cursor-pointer items-baseline gap-1.5 border-0 border-l border-border bg-transparent px-2 py-1.5 text-left text-[12px] text-theme-secondary hover:bg-theme-hover"
            >
              <span>{weekdayOf(day)}</span>
              <span
                className={cn(
                  "text-[15px] font-[560] tabular-nums",
                  day === today ? "text-accent-ink" : "text-foreground",
                )}
              >
                {Number(day.slice(8))}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {hasAllDay ? (
        <div className="grid border-b border-border" style={template}>
          <div className="px-1.5 py-1 text-[10.5px] text-theme-secondary">all day</div>
          {columns.map((column) => (
            <div
              key={column.day}
              className="flex min-w-0 flex-col gap-0.5 border-l border-border p-0.5"
            >
              {column.allDay.map((occurrence) => (
                <button
                  key={occurrence.key}
                  type="button"
                  onClick={() => onOpen(occurrence)}
                  className={cn(
                    "truncate rounded-[5px] border-0 border-l-[3px] px-1.5 py-0.5 text-left text-[11.5px]",
                    chipClass(colors.get(occurrence.calendarId)),
                    selectedKey === occurrence.key && "ring-1 ring-foreground/40",
                  )}
                >
                  {occurrence.title || "Untitled event"}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid" style={{ ...template, height: HOUR_PX * 24 }}>
          <div className="relative">
            {HOURS.slice(1).map((hour) => (
              <span
                key={hour}
                className="absolute right-1.5 -translate-y-1/2 text-[10.5px] tabular-nums text-theme-secondary"
                style={{ top: hour * HOUR_PX }}
              >
                {formatClock(hour * 60)}
              </span>
            ))}
          </div>
          {columns.map((column) => (
            <div key={column.day} className="relative border-l border-border">
              {HOURS.map((hour) => (
                <button
                  key={hour}
                  type="button"
                  tabIndex={-1}
                  aria-label={`New event on ${column.day} at ${formatClock(hour * 60)}`}
                  onClick={() => onCreate(column.day, hour)}
                  className="absolute inset-x-0 cursor-pointer border-0 border-t border-border/50 bg-transparent hover:bg-theme-hover/60"
                  style={{ top: hour * HOUR_PX, height: HOUR_PX }}
                />
              ))}
              {column.day === today ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 z-20 h-px bg-destructive"
                  style={{ top: (nowMinute / 60) * HOUR_PX }}
                />
              ) : null}
              {column.timed.map((placed) => {
                const height = Math.max(
                  ((placed.endMinute - placed.startMinute) / 60) * HOUR_PX,
                  18,
                );
                return (
                  <button
                    key={placed.occurrence.key}
                    type="button"
                    onClick={() => onOpen(placed.occurrence)}
                    className={cn(
                      "absolute z-10 flex cursor-pointer flex-col overflow-hidden rounded-[5px] border-0 border-l-[3px] px-1.5 py-0.5 text-left text-[11.5px] leading-tight",
                      chipClass(colors.get(placed.occurrence.calendarId)),
                      placed.occurrence.status === "tentative" && "opacity-70",
                      selectedKey === placed.occurrence.key && "ring-1 ring-foreground/40",
                    )}
                    style={{
                      top: (placed.startMinute / 60) * HOUR_PX,
                      height,
                      left: `calc(${(placed.column / placed.columns) * 100}% + 1px)`,
                      width: `calc(${100 / placed.columns}% - 3px)`,
                    }}
                  >
                    <span className="truncate font-[560]">
                      {placed.occurrence.title || "Untitled event"}
                    </span>
                    {height >= 32 ? (
                      <span className="truncate text-theme-secondary tabular-nums">
                        {formatClock(placed.startMinute)}–{formatClock(placed.endMinute)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
