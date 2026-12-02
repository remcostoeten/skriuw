import { useMemo } from "react";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { formatClock, occurrencesOfDay } from "@skriuw/renderer-core/calendar/layout";
import { monthGrid, monthOfKey, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { cn } from "@/shared/styling/class-names";
import { chipClass, dotClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import type { CalendarActions } from "./week-grid";

type Props = CalendarActions & {
  date: DateKey;
  today: DateKey;
  entryDates: ReadonlySet<string>;
  onOpenDay: (day: DateKey) => void;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHOWN = 3;

export function MonthGrid({ date, today, entryDates, onOpen, onCreate, onOpenDay }: Props) {
  const monthText = date.slice(0, 7);
  const cells = useMemo(() => monthGrid(monthOfKey(`${monthText}-01`)), [monthText]);
  const first = cells[0]?.key ?? date;
  const last = cells[cells.length - 1]?.key ?? date;
  const occurrences = useCalendarOccurrences(first, shiftDay(last, 1));
  const calendars = useRangeCalendars();
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const zone = deviceZone();
  const byDay = useMemo(() => {
    const found = new Map<string, ReturnType<typeof occurrencesOfDay>>();
    for (const cell of cells) {
      const touching = occurrences.filter((occurrence) => {
        const [start, end] = occurrenceDays(occurrence, zone);
        return start <= cell.key && end >= cell.key;
      });
      found.set(cell.key, occurrencesOfDay(touching, cell.key, zone));
    }
    return found;
  }, [cells, occurrences, zone]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-border">
        {WEEKDAYS.map((weekday) => (
          <div key={weekday} className="px-2 py-1.5 text-[11.5px] text-theme-secondary">
            {weekday}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 auto-rows-fr">
        {cells.map((cell) => {
          const day = byDay.get(cell.key);
          const items = [
            ...(day?.allDay.map((occurrence) => ({ occurrence, minute: null as number | null })) ??
              []),
            ...(day?.timed.map((placed) => ({
              occurrence: placed.occurrence,
              minute: placed.startMinute as number | null,
            })) ?? []),
          ];
          const shown = items.slice(0, SHOWN);
          const more = items.length - shown.length;
          return (
            <div
              key={cell.key}
              onDoubleClick={(event) => {
                if (event.target === event.currentTarget) onCreate(cell.key, null);
              }}
              className={cn(
                "flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden border-b border-l border-border p-1 first:border-l-0",
                !cell.inMonth && "bg-theme-hover/30",
              )}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpenDay(cell.key)}
                  aria-label={`Open ${cell.key}`}
                  className={cn(
                    "flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[12px] tabular-nums hover:bg-theme-hover",
                    cell.key === today
                      ? "bg-foreground text-background hover:bg-foreground"
                      : cell.inMonth
                        ? "text-foreground"
                        : "text-theme-secondary",
                  )}
                >
                  {Number(cell.key.slice(8))}
                </button>
                {entryDates.has(cell.key) ? (
                  <span
                    aria-label="Journal entry"
                    className="size-1.5 rounded-full bg-theme-secondary"
                  />
                ) : null}
              </div>
              {shown.map(({ occurrence, minute }) => (
                <button
                  key={occurrence.key}
                  type="button"
                  onClick={() => onOpen(occurrence)}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-center gap-1 rounded-[4px] border-0 px-1 py-px text-left text-[11px]",
                    minute === null
                      ? cn("border-l-[3px]", chipClass(colors.get(occurrence.calendarId)))
                      : "bg-transparent text-foreground hover:bg-theme-hover",
                  )}
                >
                  {minute !== null ? (
                    <>
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          dotClass(colors.get(occurrence.calendarId)),
                        )}
                      />
                      <span className="shrink-0 tabular-nums text-theme-secondary max-[720px]:hidden">
                        {formatClock(minute)}
                      </span>
                    </>
                  ) : null}
                  <span className="truncate">{occurrence.title || "Untitled event"}</span>
                </button>
              ))}
              {more > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpenDay(cell.key)}
                  className="cursor-pointer border-0 bg-transparent px-1 text-left text-[11px] text-theme-secondary hover:text-foreground"
                >
                  {more} more
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
