import { memo, useMemo } from "react";
import { formatClock, occurrencesByDay } from "@skriuw/renderer-core/calendar/layout";
import { formatDayHeading, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { PlusIcon } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { dotClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import type { CalendarActions } from "./week-grid";

const PLAIN_DATE = new Intl.DateTimeFormat("en", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

type Props = Pick<CalendarActions, "onOpen" | "onCreate"> & {
  date: DateKey;
  today: DateKey;
  days?: number;
  selectedKey: string | null;
};

export const AgendaList = memo(function AgendaList({
  date,
  today,
  days = 56,
  selectedKey,
  onOpen,
  onCreate,
}: Props) {
  const dayList = useMemo(
    () => Array.from({ length: days }, (_, offset) => shiftDay(date, offset)),
    [date, days],
  );
  const end = shiftDay(date, days);
  const occurrences = useCalendarOccurrences(date, end);
  const calendars = useRangeCalendars();
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const zone = useMemo(() => deviceZone(), []);
  const groups = useMemo(() => {
    const byDay = occurrencesByDay(occurrences, dayList, zone);
    const found: {
      day: DateKey;
      rows: { key: string; occurrence: (typeof occurrences)[number]; label: string }[];
    }[] = [];
    for (const day of dayList) {
      const bucket = byDay.get(day);
      if (!bucket || (bucket.allDay.length === 0 && bucket.timed.length === 0)) continue;
      found.push({
        day,
        rows: [
          ...bucket.allDay.map((occurrence) => ({
            key: occurrence.key,
            occurrence,
            label: "All day",
          })),
          ...[...bucket.timed]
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
  }, [dayList, occurrences, zone]);

  return (
    <div
      data-calendar-day={date}
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest("button")) {
          onCreate({ day: date, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 });
        }
      }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
    >
      {groups.length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-6 text-[13px] text-theme-secondary">
          <span>
            {days === 1
              ? "Nothing planned on this day."
              : `Nothing planned in the next ${Math.round(days / 7)} weeks.`}
          </span>
          <button
            type="button"
            onClick={() =>
              onCreate({ day: date, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 })
            }
            className="cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-1 text-[12px] text-foreground transition-colors duration-75 hover:bg-theme-hover"
          >
            New event
          </button>
        </div>
      ) : null}
      {groups.map((group) => (
        <section
          key={group.day}
          data-calendar-day={group.day}
          className="group/section mb-3 max-w-[44rem]"
        >
          {days === 1 ? null : (
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 className="m-0 flex items-baseline gap-2 text-[12.5px] font-[560] text-foreground">
                <span className={cn(group.day === today && "text-accent-ink")}>
                  {formatDayHeading(group.day, today)}
                </span>
                <span className="font-normal text-theme-secondary">
                  {PLAIN_DATE.format(new Date(`${group.day}T12:00:00`))}
                </span>
              </h3>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`New event on ${group.day}`}
                onClick={() =>
                  onCreate({ day: group.day, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 })
                }
                className="flex size-5 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary pointer-fine:opacity-0 transition-[opacity,background-color,color] duration-75 pointer-fine:group-hover/section:opacity-100 hover:bg-theme-hover hover:text-foreground pointer-fine:focus-visible:opacity-100"
              >
                <PlusIcon size={12} />
              </button>
            </div>
          )}
          <ul className="m-0 list-none p-0">
            {group.rows.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  data-event-key={row.occurrence.key}
                  data-calendar-day={group.day}
                  onClick={() => onOpen(row.occurrence)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] transition-[background-color] duration-75 ease-out hover:bg-theme-hover",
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
});
