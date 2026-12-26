import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  calendarKeyMove,
  monthGrid,
  monthOfKey,
  monthPrefix,
  parseDateKey,
  shiftMonth,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { COMPACT_VIEWPORT_QUERY } from "@/shared/viewport/queries";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import { useToday } from "@/shared/format/use-today";
import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { EntryMenu, MoodRow, WordGoal } from "../entry/controls";
import { EntryEditor } from "../entry/entry-editor";
import { MOOD_LEVELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { MOOD_OPTIONS } from "../model";
import { type JournalEntry } from "@skriuw/renderer-core/journal/entries";
import { openJournalDay, openJournalDayOffset } from "../navigation";
import {
  dayCount,
  dayHeading,
  entryCount,
  monthTitle,
  weekdayLabels,
  wordCountText,
} from "../text";
import { longDate } from "@/shared/i18n/dates";
import { FindField, useFind } from "./find";
import { useEntries, useRecalled, useScrollTopOn, useTotals } from "./hooks";
import { boardDays, monthShowing } from "./month-days";
import {
  MOOD_FILL,
  MoodDot,
  dayLabel,
  entryTitle,
  iconButton,
  quietButton,
  shortDate,
  type JournalViewProps,
} from "./parts";
import { TrendStrip } from "./trend-strip";

const ALIASES: Partial<Record<string, string>> = {
  ArrowLeft: "Home",
  ArrowRight: "End",
  ArrowUp: "PageUp",
  ArrowDown: "PageDown",
};

const MONTH_NAME = localDateFormat({ month: "short" }, "en");

type View = "month" | "year";
type ByDate = ReadonlyMap<DateKey, JournalEntry>;

export function MonthView({ store, selected, headerSlot }: JournalViewProps) {
  const t = useT();
  const today = useToday();
  const { entries, byDate, tags } = useEntries(store);
  const totals = useTotals(store, entries);
  const { query, setQuery, text, matches, day } = useFind(store, selected);
  const [month, setMonth] = useState<MonthKey>(() => monthOfKey(selected));
  const [view, setView] = useState<View>("month");
  const compact = useMediaQuery(COMPACT_VIEWPORT_QUERY);
  const [open, setOpen] = useState(!compact);
  const [mood, setMood] = useState<MoodLevel | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const filtered = text.length > 0 || mood !== null;
  const hits = useMemo(
    () => matches.filter((entry) => mood === null || entry.mood === mood),
    [matches, mood],
  );
  const hitKeys = useMemo(
    () => (filtered ? new Set(hits.map((entry) => entry.dateKey)) : null),
    [filtered, hits],
  );

  useEffect(() => setMonth((shown) => monthShowing(shown, selected, today)), [selected, today]);

  function show(key: DateKey): void {
    setOpen(true);
    setView("month");
    setMonth(view === "year" ? monthOfKey(key) : monthShowing(month, key, today));
    openJournalDay(key);
  }

  function close(): void {
    setOpen(false);
    requestAnimationFrame(() =>
      gridRef.current?.querySelector<HTMLElement>(`[data-cell="${selected}"]`)?.focus(),
    );
  }

  function step(offset: number): void {
    setMonth(shiftMonth(month, view === "year" ? offset * 12 : offset));
  }

  function nextHit(): void {
    if (day !== null) {
      setQuery("");
      show(day);
      return;
    }
    if (!filtered) return;
    const next = hits.find((entry) => entry.dateKey < selected) ?? hits[0];
    if (next) show(next.dateKey);
  }

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && open && view === "month") close();
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {headerSlot &&
          createPortal(
            <>
              <h2
                className="m-0 mr-1 ml-2.5 w-36 text-[15px] font-medium text-foreground"
                aria-live="polite"
              >
                {view === "year" ? month.year : monthTitle(month)}
              </h2>
              <button
                type="button"
                aria-label={
                  view === "year" ? t("journal.previousYear") : t("journal.previousMonth")
                }
                className={iconButton}
                onClick={() => step(-1)}
              >
                <ChevronLeftIcon size={16} />
              </button>
              <button
                type="button"
                aria-label={view === "year" ? t("journal.nextYear") : t("journal.nextMonth")}
                className={iconButton}
                onClick={() => step(1)}
              >
                <ChevronRightIcon size={16} />
              </button>
              <button type="button" className={quietButton} onClick={() => show(today)}>
                {t("journal.today")}
              </button>
              <span className="ml-auto flex items-center gap-1">
                <FindField
                  value={query}
                  onChange={setQuery}
                  onEnter={nextHit}
                  hint={text ? entryCount(hits.length) : ""}
                  className="w-40"
                />
                <button
                  type="button"
                  className={quietButton}
                  aria-pressed={view === "year"}
                  onClick={() => setView(view === "year" ? "month" : "year")}
                >
                  {t("journal.year")}
                </button>
              </span>
            </>,
            headerSlot,
          )}
        {filtered && (
          <div className="flex min-h-9 items-center gap-1 px-5.5 text-[12px] text-theme-secondary">
            {day !== null
              ? t("journal.enterOpens", { date: shortDate(day) })
              : hits.length === 0
                ? t("journal.noEntryOrDate")
                : t("journal.entriesFound", { entries: entryCount(hits.length) })}
            {day === null && hits.length > 0 && (
              <button type="button" className={cn(quietButton, "h-7")} onClick={nextHit}>
                {t("journal.nextOlder")}
              </button>
            )}
            <button
              type="button"
              className={cn(quietButton, "h-7")}
              onClick={() => {
                setQuery("");
                setMood(null);
              }}
            >
              {t("journal.clear")}
            </button>
          </div>
        )}
        <div ref={gridRef} className="min-h-0 flex-1 overflow-y-auto">
          {view === "month" ? (
            <MonthBoard
              month={month}
              selected={selected}
              byDate={byDate}
              hitKeys={hitKeys}
              metDates={totals.metDates}
              onOpen={show}
              onMonth={setMonth}
            />
          ) : (
            <YearBoard
              year={month.year}
              selected={selected}
              entries={entries}
              byDate={byDate}
              hitKeys={hitKeys}
              onOpen={show}
              onMonth={(next) => {
                setMonth(next);
                setView("month");
              }}
            />
          )}
          {view === "year" && (
            <div className="grid grid-cols-[minmax(0,320px)_minmax(0,1fr)] gap-12 px-6 pt-6 pb-10 max-[899px]:grid-cols-1">
              <TrendStrip entries={entries} />
              <div className="text-[13px] leading-relaxed text-theme-secondary">
                <p className="m-0">
                  {totals.goalDays === null
                    ? t("journal.totalsStreak", {
                        entries: entryCount(totals.entries),
                        words: wordCountText(totals.words),
                        streak: dayCount(totals.streak),
                      })
                    : t("journal.totalsStreakGoal", {
                        entries: entryCount(totals.entries),
                        words: wordCountText(totals.words),
                        streak: dayCount(totals.streak),
                        goalDays: dayCount(totals.goalDays),
                        inARow: totals.goalStreak ?? 0,
                      })}
                </p>
                <div className="-ml-2.5 mt-2 flex flex-wrap">
                  {tags.map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      className={quietButton}
                      aria-pressed={text === `#${tag.name}`}
                      onClick={() => setQuery(text === `#${tag.name}` ? "" : `#${tag.name}`)}
                    >
                      #{tag.name}
                      <span className="text-theme-dim">{tag.entryCount}</span>
                    </button>
                  ))}
                </div>
                <div className="-ml-2.5 flex flex-wrap">
                  {MOOD_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={cn(quietButton, "gap-2")}
                      aria-pressed={mood === level}
                      onClick={() => setMood(mood === level ? null : level)}
                    >
                      <MoodDot mood={level} />
                      {MOOD_OPTIONS[level].label}
                      <span className="text-theme-dim">
                        {entries.filter((entry) => entry.mood === level).length}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {open && view === "month" && (
        <DayPanel store={store} selected={selected} entries={entries} onClose={close} />
      )}
    </div>
  );
}

function MonthBoard({
  month,
  selected,
  byDate,
  hitKeys,
  metDates,
  onOpen,
  onMonth,
}: {
  month: MonthKey;
  selected: DateKey;
  byDate: ByDate;
  hitKeys: ReadonlySet<DateKey> | null;
  metDates: ReadonlySet<DateKey> | undefined;
  onOpen: (key: DateKey) => void;
  onMonth: (month: MonthKey) => void;
}) {
  const t = useT();
  const today = useToday();
  const days = boardDays(month, today);
  const ref = useRef<HTMLDivElement>(null);
  const pending = useRef<DateKey | null>(null);
  const tabStop = days.some((day) => day.key === selected)
    ? selected
    : days.find((day) => day.inMonth)?.key;

  function focusCell(key: DateKey): boolean {
    const cell = ref.current?.querySelector<HTMLElement>(`[data-cell="${key}"]`);
    cell?.focus();
    return cell !== null && cell !== undefined;
  }

  useEffect(() => {
    if (pending.current === null) return;
    focusCell(pending.current);
    pending.current = null;
  }, [month]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const key = event.target instanceof HTMLElement ? event.target.dataset.cell : undefined;
    const pressed = event.shiftKey ? (ALIASES[event.key] ?? event.key) : event.key;
    const next = key ? calendarKeyMove(key, pressed) : null;
    if (next === null) return;
    event.preventDefault();
    if (!focusCell(next)) {
      pending.current = next;
      onMonth(monthOfKey(next));
    }
  }

  return (
    <div className="flex h-full min-h-[420px] flex-col px-3 pb-3 max-[599px]:min-h-0">
      <div aria-hidden="true" className="grid grid-cols-7 text-[12px] text-theme-dim">
        {weekdayLabels().map((label) => (
          <span key={label} className="px-2.5 py-2">
            {label}
          </span>
        ))}
      </div>
      <div
        ref={ref}
        role="group"
        aria-label={monthTitle(month)}
        onKeyDown={handleKeyDown}
        className="grid min-h-0 flex-1 auto-rows-fr grid-cols-7 border-t border-theme-divider"
      >
        {days.map(({ key, dayOfMonth, inMonth }) => {
          const entry = byDate.get(key);
          const active = key === selected;
          return (
            <button
              key={key}
              type="button"
              data-cell={key}
              tabIndex={key === tabStop ? 0 : -1}
              aria-label={
                metDates?.has(key)
                  ? t("journal.metWordGoal", { day: dayLabel(key, entry) })
                  : dayLabel(key, entry)
              }
              aria-current={active ? "date" : undefined}
              onClick={() => onOpen(key)}
              className={cn(
                "flex min-h-14 min-w-0 cursor-pointer flex-col items-stretch overflow-hidden border-0 border-b border-solid border-theme-divider bg-transparent px-2.5 py-2 text-left transition-[background-color,opacity] duration-150 hover:bg-theme-hover/60 focus-visible:bg-theme-hover focus-visible:outline-none",
                active && "bg-theme-hover hover:bg-theme-hover",
                !inMonth && "[&>*]:opacity-70",
                hitKeys && !hitKeys.has(key) && "[&>*]:opacity-20",
              )}
            >
              <span className="flex items-center gap-2 text-[12px] tabular-nums">
                <span
                  className={cn(
                    "whitespace-nowrap text-theme-secondary",
                    key === today && "font-semibold text-foreground",
                  )}
                >
                  {dayOfMonth === 1 && (
                    <span className="max-[899px]:hidden">
                      {MONTH_NAME().format(parseDateKey(key))}{" "}
                    </span>
                  )}
                  {dayOfMonth}
                </span>
                {entry && (
                  <MoodDot
                    mood={entry.mood}
                    className={cn(
                      "size-1.5",
                      !entry.mood && "bg-theme-dim",
                      metDates?.has(key) && "w-3",
                    )}
                  />
                )}
              </span>
              {entry && (
                <span className="mt-1.5 line-clamp-2 text-[13px] leading-[1.35] text-foreground max-[899px]:hidden">
                  {entryTitle(entry)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function YearBoard({
  year,
  selected,
  entries,
  byDate,
  hitKeys,
  onOpen,
  onMonth,
}: {
  year: number;
  selected: DateKey;
  entries: readonly JournalEntry[];
  byDate: ByDate;
  hitKeys: ReadonlySet<DateKey> | null;
  onOpen: (key: DateKey) => void;
  onMonth: (month: MonthKey) => void;
}) {
  const months = Array.from({ length: 12 }, (_, month) => ({ year, month }));
  const today = useToday();
  useT();
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-8 gap-y-6 border-b border-theme-divider px-6 pt-3 pb-6">
      {months.map((month) => {
        const total = entries.filter((entry) =>
          entry.dateKey.startsWith(monthPrefix(month)),
        ).length;
        return (
          <section key={month.month} aria-label={monthTitle(month)}>
            <button
              type="button"
              className={cn(quietButton, "-ml-2.5 h-7 text-foreground")}
              onClick={() => onMonth(month)}
            >
              {MONTH_NAME().format(new Date(year, month.month, 1))}
              <span className="text-theme-dim">{total > 0 ? total : ""}</span>
            </button>
            <div className="mt-1 grid grid-cols-7 gap-[3px]">
              {monthGrid(month).map(({ key, inMonth }) => {
                const entry = byDate.get(key);
                if (!inMonth) return <span key={key} />;
                return (
                  <button
                    key={key}
                    type="button"
                    tabIndex={entry || key === selected ? 0 : -1}
                    aria-label={dayLabel(key, entry)}
                    title={entry ? `${shortDate(key)}: ${entryTitle(entry)}` : shortDate(key)}
                    onClick={() => onOpen(key)}
                    className={cn(
                      "aspect-[1.5] cursor-pointer rounded-[3px] border-0 p-0 transition-[background-color,opacity] duration-150 focus-visible:bg-foreground focus-visible:outline-none",
                      entry
                        ? cn(
                            entry.mood ? MOOD_FILL[entry.mood] : "bg-theme-dim",
                            "opacity-75 hover:opacity-100",
                          )
                        : "bg-theme-hover hover:bg-theme-active",
                      !entry && key > today && "bg-theme-hover/40",
                      key === selected && "bg-foreground opacity-100",
                      hitKeys && !hitKeys.has(key) && "opacity-20",
                    )}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DayPanel({
  store,
  selected,
  entries,
  onClose,
}: {
  store: RendererStore;
  selected: DateKey;
  entries: readonly JournalEntry[];
  onClose: () => void;
}) {
  const t = useT();
  const today = useToday();
  const recalled = useRecalled(entries, selected);
  const scroller = useScrollTopOn(selected);
  return (
    <aside
      aria-label={longDate(selected)}
      className="flex w-[44%] max-w-[620px] min-w-[380px] shrink-0 animate-in flex-col border-l border-theme-divider bg-theme-editor fade-in slide-in-from-right-3 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:animate-none max-[899px]:absolute max-[899px]:inset-0 max-[899px]:z-10 max-[899px]:w-full max-[899px]:max-w-none max-[899px]:min-w-0"
    >
      <div className="flex h-11 shrink-0 items-center px-3">
        <p
          className="m-0 mr-auto min-w-0 truncate pl-4 text-[13px] text-theme-secondary"
          aria-live="polite"
        >
          <span className="text-foreground">{dayHeading(selected, today)}</span>
          <span className="ml-2">{shortDate(selected)}</span>
        </p>
        <button
          type="button"
          aria-label={t("journal.previousDay")}
          className={iconButton}
          onClick={() => openJournalDayOffset(-1)}
        >
          <ChevronLeftIcon size={16} />
        </button>
        <button
          type="button"
          aria-label={t("journal.nextDay")}
          className={iconButton}
          onClick={() => openJournalDayOffset(1)}
        >
          <ChevronRightIcon size={16} />
        </button>
        <EntryMenu store={store} dateKey={selected} />
        <button
          type="button"
          aria-label={t("journal.closeDay")}
          className={iconButton}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <div ref={scroller} className="editor-scroll min-h-0 flex-1 overflow-y-auto px-7 pt-6 pb-10">
        <EntryEditor store={store} dateKey={selected} onLeave={onClose} />
        <footer className="mt-6 flex flex-col items-start gap-1 border-t border-theme-divider pt-4">
          <MoodRow store={store} dateKey={selected} />
          <div className="-ml-1.5">
            <WordGoal store={store} dateKey={selected} />
          </div>
          {recalled.map(({ entry, label }) => (
            <button
              key={entry.noteId}
              type="button"
              className={cn(quietButton, "-ml-2.5 max-w-full shrink")}
              onClick={() => openJournalDay(entry.dateKey)}
            >
              {label}
              <span className="min-w-0 truncate text-foreground">{entryTitle(entry)}</span>
            </button>
          ))}
        </footer>
      </div>
    </aside>
  );
}
