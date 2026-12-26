import { Popover } from "@base-ui/react/popover";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { formatLocale } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";

type Props = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
};

const WEEKDAYS = [
  "shared.weekdayMonday",
  "shared.weekdayTuesday",
  "shared.weekdayWednesday",
  "shared.weekdayThursday",
  "shared.weekdayFriday",
  "shared.weekdaySaturday",
  "shared.weekdaySunday",
] as const;
const GRID_CELLS = 42;
const KEY_STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

const navButton =
  "inline-flex size-7 pointer-coarse:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground";

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function longDay(date: Date): string {
  return new Intl.DateTimeFormat(formatLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

/**
 * @name DatePicker
 * @description A date field that opens a month grid in a Base UI popover.
 * Arrow keys move the day, Shift+arrow the month, T goes to today, Enter
 * picks, Escape closes the grid only. ArrowDown on the field opens it.
 * @example <DatePicker label="Starts" value="2026-12-16" onChange={setDay} />
 */
export function DatePicker({ value, onChange, label, className }: Props) {
  const t = useT();
  const selected = parseDay(value);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState<Date>(() => selected ?? new Date());
  const [month, setMonth] = useState<Date>(() => monthStart(selected ?? new Date()));
  const grid = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const hint = useId();
  const today = dayKey(new Date());
  const offset = (month.getDay() + 6) % 7;
  const days = Array.from(
    { length: GRID_CELLS },
    (_, index) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + index),
  );

  function show(next: boolean): void {
    if (next) {
      const anchor = selected ?? new Date();
      setFocused(anchor);
      setMonth(monthStart(anchor));
    }
    setOpen(next);
  }

  function pick(date: Date): void {
    onChange(dayKey(date));
    setOpen(false);
  }

  function moveFocus(next: Date): void {
    setFocused(next);
    if (next.getMonth() !== month.getMonth() || next.getFullYear() !== month.getFullYear()) {
      setMonth(monthStart(next));
    }
    keyboard.current = true;
  }

  useEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(focused)}"]`)?.focus();
  }, [focused]);

  function onGridKey(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "t" || event.key === "T") {
      event.preventDefault();
      moveFocus(new Date());
      return;
    }
    const step = KEY_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      moveFocus(
        event.shiftKey
          ? new Date(focused.getFullYear(), focused.getMonth() + Math.sign(step), focused.getDate())
          : addDays(focused, step),
      );
    }
  }

  function shiftMonth(by: number): void {
    const next = new Date(month.getFullYear(), month.getMonth() + by, 1);
    setMonth(next);
    setFocused(next);
  }

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger
        aria-label={selected ? `${label}, ${longDay(selected)}` : label}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            show(true);
          }
        }}
        className={cn(
          "flex h-8 w-full min-w-0 cursor-pointer items-center rounded-md border border-border bg-transparent px-2 text-left text-[13px] text-foreground outline-none transition-colors hover:border-foreground/30 focus-visible:border-foreground/50 data-[popup-open]:border-foreground/50",
          className,
        )}
      >
        <span className="truncate">{selected ? longDay(selected) : t("shared.pickDate")}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50"
        >
          <Popover.Popup
            aria-label={label}
            aria-describedby={hint}
            initialFocus={(openType) =>
              openType === "touch"
                ? false
                : (grid.current?.querySelector<HTMLButtonElement>(
                    `[data-day="${dayKey(focused)}"]`,
                  ) ?? true)
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setOpen(false);
              }
            }}
            className="w-64 rounded-lg border pointer-coarse:w-[min(22rem,calc(100vw-1.5rem))] pointer-coarse:p-3 border-border bg-popover p-2 text-popover-foreground shadow-xl outline-none"
          >
            <span id={hint} className="sr-only">
              {t("shared.datePickerHint")}
            </span>
            <div className="mb-1 flex items-center justify-between gap-1">
              <button
                type="button"
                aria-label={t("shared.previousMonth")}
                onClick={() => shiftMonth(-1)}
                className={navButton}
              >
                <ChevronLeftIcon size={13} />
              </button>
              <span
                aria-live="polite"
                className="min-w-0 truncate text-xs font-medium text-foreground pointer-coarse:text-sm"
              >
                {new Intl.DateTimeFormat(formatLocale(), { month: "long", year: "numeric" }).format(
                  month,
                )}
              </span>
              <button
                type="button"
                aria-label={t("shared.nextMonth")}
                onClick={() => shiftMonth(1)}
                className={navButton}
              >
                <ChevronRightIcon size={13} />
              </button>
            </div>
            <div
              ref={grid}
              role="group"
              aria-label={label}
              onKeyDown={onGridKey}
              className="grid grid-cols-7"
            >
              {WEEKDAYS.map((weekday) => (
                <span
                  key={weekday}
                  aria-hidden="true"
                  className="flex h-7 items-center justify-center text-[10px] font-medium uppercase text-muted-foreground/60"
                >
                  {t(weekday)}
                </span>
              ))}
              {days.map((day) => {
                const key = dayKey(day);
                const isSelected = key === value;
                const inMonth = day.getMonth() === month.getMonth();
                return (
                  <button
                    key={key}
                    type="button"
                    data-day={key}
                    tabIndex={key === dayKey(focused) ? 0 : -1}
                    aria-label={longDay(day)}
                    aria-pressed={isSelected}
                    aria-current={key === today ? "date" : undefined}
                    onClick={() => pick(day)}
                    className={cn(
                      "flex h-8 cursor-pointer items-center justify-center rounded-md text-[12px] tabular-nums pointer-coarse:h-11 pointer-coarse:text-sm outline-none transition-colors",
                      isSelected
                        ? "bg-primary font-medium text-primary-foreground"
                        : cn(
                            "hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
                            key === today
                              ? "font-semibold text-primary"
                              : inMonth
                                ? "text-foreground/80"
                                : "text-muted-foreground/40",
                          ),
                    )}
                  >
                    {day.getDate()}
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 flex border-t border-border/60 pt-1.5">
              <button
                type="button"
                onClick={() => pick(new Date())}
                className="flex-1 cursor-pointer rounded-md px-2 py-1 pointer-coarse:py-3 pointer-coarse:text-sm text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
              >
                {t("shared.today")}
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
