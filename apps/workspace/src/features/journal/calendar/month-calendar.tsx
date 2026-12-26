import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { ChevronLeftIcon, ChevronRightIcon } from "@/shared/icons/static";
import { monthTitle, weekdayLabels } from "../text";
import { longDate } from "@/shared/i18n/dates";
import {
  calendarKeyMove,
  monthGrid,
  monthOfKey,
  sameMonth,
  shiftMonth,
  todayKey,
  type CalendarDay,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";

type Props = {
  month: MonthKey;
  selected: DateKey | null;
  entryDates: ReadonlySet<DateKey>;
  goalDates?: ReadonlySet<DateKey>;
  onSelectDay: (key: DateKey) => void;
  onMonthChange: (month: MonthKey) => void;
};

const navButtonClass =
  "flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-foreground focus-visible:outline-none pointer-coarse:size-11";

/**
 * Shift+arrow stands in for the Home/End/PageUp/PageDown cluster, which a 60%
 * keyboard only exposes behind a Fn layer.
 */
const SHIFT_ARROW_ALIASES: Record<string, string | undefined> = {
  ArrowLeft: "Home",
  ArrowRight: "End",
  ArrowUp: "PageUp",
  ArrowDown: "PageDown",
};

/**
 * The day that owns the grid's single tab stop. Prefers the day the user last
 * moved to, then the selected day, then today, so tabbing into the calendar
 * always lands somewhere meaningful — and never on all 42 days in turn.
 */
function tabStopDay(
  days: readonly CalendarDay[],
  candidates: readonly (DateKey | null)[],
): DateKey | null {
  for (const candidate of candidates) {
    if (candidate !== null && days.some((day) => day.key === candidate)) {
      return candidate;
    }
  }
  return days.find((day) => day.inMonth)?.key ?? null;
}

function dayLabel(key: DateKey, hasEntry: boolean, metGoal: boolean): string {
  if (!hasEntry) {
    return longDate(key);
  }
  return t(metGoal ? "journal.dayHasEntryMetGoal" : "journal.dayHasEntry", {
    date: longDate(key),
  });
}

/**
 * The Monday-first month grid shared by the journal sidebar and the notes
 * sidebar, with a dot under every day that has an entry, stretched to a dash on
 * days that met the word goal. The month keeps a single tab stop; arrows move
 * the focused day, Home/End (or shift+left/right) span the week, PageUp/PageDown
 * (or shift+up/down) step a month, and Enter opens the focused day.
 */
export function JournalCalendar({
  month,
  selected,
  entryDates,
  goalDates,
  onSelectDay,
  onMonthChange,
}: Props) {
  const t = useT();
  const days = useMemo(() => monthGrid(month), [month]);
  const today = todayKey();
  const [roving, setRoving] = useState<DateKey | null>(selected);
  const dayRefs = useRef(new Map<DateKey, HTMLButtonElement>());
  const pendingFocus = useRef(false);

  useEffect(() => {
    setRoving(selected);
  }, [selected]);

  useEffect(() => {
    if (!pendingFocus.current) {
      return;
    }
    pendingFocus.current = false;
    if (roving !== null) {
      dayRefs.current.get(roving)?.focus();
    }
  }, [roving, month]);

  const registerDay = useCallback((key: DateKey, node: HTMLButtonElement | null) => {
    if (node === null) {
      dayRefs.current.delete(key);
      return;
    }
    dayRefs.current.set(key, node);
  }, []);

  const tabStop = tabStopDay(days, [roving, selected, today]);

  function moveTo(key: DateKey): void {
    pendingFocus.current = true;
    setRoving(key);
    const target = monthOfKey(key);
    if (!sameMonth(target, month)) {
      onMonthChange(target);
    }
  }

  function handleGridKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.altKey || event.ctrlKey || event.metaKey || tabStop === null) {
      return;
    }
    const pressed = event.shiftKey ? (SHIFT_ARROW_ALIASES[event.key] ?? event.key) : event.key;
    const next = calendarKeyMove(tabStop, pressed);
    if (next === null) {
      return;
    }
    event.preventDefault();
    moveTo(next);
  }

  function changeMonth(offset: number): void {
    onMonthChange(shiftMonth(month, offset));
  }

  return (
    <div>
      <div className="mb-1 flex items-center gap-1">
        <button
          type="button"
          onClick={() => changeMonth(-1)}
          className={navButtonClass}
          aria-label={t("journal.previousMonth")}
        >
          <ChevronLeftIcon size={14} />
        </button>
        <button
          type="button"
          onClick={() => changeMonth(1)}
          className={navButtonClass}
          aria-label={t("journal.nextMonth")}
        >
          <ChevronRightIcon size={14} />
        </button>
        <span aria-live="polite" className="ml-1 text-[11px] font-semibold text-foreground/90">
          {monthTitle(month)}
        </span>
      </div>
      <div aria-hidden="true" className="grid grid-cols-7">
        {weekdayLabels().map((label) => (
          <div
            key={label}
            className="flex h-6 items-center justify-center text-[9px] font-medium uppercase tracking-wider text-muted-foreground/50"
          >
            {label}
          </div>
        ))}
      </div>
      <div
        role="group"
        aria-label={t("journal.monthGridHelp", { month: monthTitle(month) })}
        onKeyDown={handleGridKeyDown}
        className="grid grid-cols-7 gap-0.5"
      >
        {days.map((day) => {
          const isSelected = day.key === selected;
          const isToday = day.key === today;
          const hasEntry = entryDates.has(day.key);
          const metGoal = goalDates?.has(day.key) === true;
          let dayClass = "text-foreground/70 hover:border-border hover:bg-muted";
          if (!day.inMonth) {
            dayClass = "text-muted-foreground/25 hover:border-border hover:bg-muted";
          }
          if (isToday && !isSelected) {
            dayClass = "border-border font-bold text-foreground";
          }
          if (isSelected) {
            dayClass = "border-border bg-muted font-semibold text-foreground";
          }
          return (
            <button
              type="button"
              key={day.key}
              ref={(node) => registerDay(day.key, node)}
              onClick={() => {
                setRoving(day.key);
                onSelectDay(day.key);
              }}
              tabIndex={day.key === tabStop ? 0 : -1}
              data-date-key={day.key}
              aria-label={dayLabel(day.key, hasEntry, metGoal)}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
              className={`relative flex h-7 w-full items-center justify-center rounded-sm border border-transparent text-[11px] transition-colors focus-visible:outline-none ${dayClass}`}
            >
              {day.dayOfMonth}
              {hasEntry && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-0.5 left-1/2 h-1 -translate-x-1/2 rounded-full ${
                    metGoal ? "w-2.5" : "w-1"
                  } ${isSelected ? "bg-foreground/60" : "bg-primary"}`}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
