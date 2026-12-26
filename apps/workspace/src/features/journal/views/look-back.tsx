import { useMemo, useRef, useState } from "react";
import {
  monthOfKey,
  parseDateKey,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useToday } from "@/shared/format/use-today";
import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { JournalCalendar } from "../calendar/month-calendar";
import { groupEntriesByMonth } from "@skriuw/renderer-core/journal/totals";
import { openJournalDay } from "../navigation";
import { dayCount, dayHeading, entryCount, monthTitle, wordCountText } from "../text";
import { FindField, useFind } from "./find";
import { useEntries, useTotals } from "./hooks";
import { MoodDot, dayRow, entryTitle, excerptOf, moveFocus, quietButton, shortDate } from "./parts";
import { TrendStrip } from "./trend-strip";

const DAY_OF_YEAR = localDateFormat({ day: "numeric", month: "long", year: "numeric" }, "en");

type Props = {
  store: RendererStore;
  selected: DateKey;
  onClose: () => void;
};

export function LookBack({ store, selected, onClose }: Props) {
  const t = useT();
  const today = useToday();
  const [month, setMonth] = useState<MonthKey>(() => monthOfKey(selected));
  const { entries, byDate, tags } = useEntries(store);
  const entryDates = useMemo(() => new Set(byDate.keys()), [byDate]);
  const { query, setQuery, text, matches, day } = useFind(store, selected);
  const totals = useTotals(store, entries);
  const months = useMemo(() => groupEntriesByMonth(matches), [matches]);
  const listRef = useRef<HTMLDivElement>(null);

  function open(key: string): void {
    if (key === selected) onClose();
    else openJournalDay(key);
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-8 [scrollbar-gutter:stable] max-[899px]:px-4">
      <div className="mx-auto w-full max-w-[680px] pt-6 pb-16">
        <FindField
          autoFocus
          value={query}
          onChange={setQuery}
          onLeave={onClose}
          hint={text ? entryCount(matches.length) : ""}
          onEnter={() => {
            const key = day ?? matches[0]?.dateKey;
            if (key && text) open(key);
          }}
          onDown={() => listRef.current?.querySelector<HTMLElement>("[data-row]")?.focus()}
          className="-mx-2.5 h-10"
        />
        {text.length === 0 && (
          <>
            <div className="mt-8 grid grid-cols-[236px_minmax(0,1fr)] gap-x-10 gap-y-6 max-[599px]:grid-cols-1">
              <JournalCalendar
                month={month}
                selected={selected}
                entryDates={entryDates}
                goalDates={totals.metDates}
                onSelectDay={open}
                onMonthChange={setMonth}
              />
              <TrendStrip entries={entries} />
            </div>
            <p className="mt-6 text-[15px] leading-relaxed text-theme-secondary">
              <b className="font-medium text-foreground">{entryCount(totals.entries)}</b>
              {` ${t("journal.and")} `}
              <b className="font-medium text-foreground">{wordCountText(totals.words)}</b>
              {", "}
              {totals.goalDays === null
                ? t("journal.thisMonthStreak", {
                    thisMonth: totals.thisMonth,
                    streak: dayCount(totals.streak),
                  })
                : t("journal.thisMonthStreakGoal", {
                    thisMonth: totals.thisMonth,
                    streak: dayCount(totals.streak),
                    goalDays: dayCount(totals.goalDays),
                    inARow: totals.goalStreak ?? 0,
                  })}
            </p>
            <div className="-mx-2.5 mt-4 flex flex-wrap">
              {tags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  className={quietButton}
                  onClick={() => setQuery(`#${tag.name}`)}
                >
                  #{tag.name}
                  <span className="text-theme-dim">{tag.entryCount}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <div
          ref={listRef}
          className="-mx-2.5 mt-6"
          onKeyDown={(event) => moveFocus(event, "[data-row]")}
        >
          {day !== null && (
            <button type="button" data-row className={dayRow} onClick={() => open(day)}>
              {t("journal.goToDay", { day: dayHeading(day, today) })}
              <span className="text-theme-secondary">
                {DAY_OF_YEAR().format(parseDateKey(day))}
              </span>
            </button>
          )}
          {text.length > 0 && matches.length === 0 && day === null && (
            <p className="px-2.5 text-[13px] text-theme-secondary">
              {t("journal.noEntryOrDateFor", { query: query.trim() })}
            </p>
          )}
          {months.map(({ month, entries: rows }) => (
            <section key={monthTitle(month)} className="mb-6">
              <h2 className="m-0 px-2.5 pb-1 text-[13px] font-normal text-theme-dim">
                {monthTitle(month)}
              </h2>
              {rows.map((entry) => (
                <button
                  key={entry.noteId}
                  type="button"
                  data-row
                  aria-current={entry.dateKey === selected ? "date" : undefined}
                  className={dayRow}
                  onClick={() => open(entry.dateKey)}
                >
                  <span className="w-12 shrink-0 text-theme-secondary tabular-nums">
                    {shortDate(entry.dateKey).replace(/,? \d{4}$/, "")}
                  </span>
                  <MoodDot mood={entry.mood} className="translate-y-[-1px]" />
                  <span className="shrink-0 max-[599px]:min-w-0 max-[599px]:truncate">
                    {entryTitle(entry)}
                  </span>
                  <span className="min-w-0 truncate text-theme-dim max-[599px]:hidden">
                    {excerptOf(store, entry.noteId)}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
