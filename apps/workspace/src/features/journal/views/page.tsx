import { useEffect, useRef, useState } from "react";
import type { TouchEvent } from "react";
import { createPortal } from "react-dom";
import { parseDateKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useToday } from "@/shared/format/use-today";
import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { ChevronLeftIcon, ChevronRightIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import type { SwipeStart } from "@/shared/touch/swipe";
import { EntryMenu, MoodRow, WordGoal } from "../entry/controls";
import { EntryEditor } from "../entry/entry-editor";
import {
  onJournalSearchFocus,
  openJournalDay,
  openJournalDayOffset,
  openJournalToday,
} from "../navigation";
import { dayHeading } from "../text";
import { daySwipeStep } from "../navigation/day-swipe";
import { useEntries, useRecalled, useScrollTopOn } from "./hooks";
import { LookBack } from "./look-back";
import { sevenDays } from "./page-days";
import {
  MoodDot,
  dayLabel,
  dayRow,
  entryTitle,
  excerptOf,
  iconButton,
  quietButton,
  type JournalViewProps,
} from "./parts";

const WEEKDAY = localDateFormat({ weekday: "short" }, "en");
const DAY_OF_YEAR = localDateFormat({ day: "numeric", month: "long", year: "numeric" }, "en");

export function PageView({ store, selected, headerSlot }: JournalViewProps) {
  const t = useT();
  const today = useToday();
  const [looking, setLooking] = useState(false);
  const lookRef = useRef<HTMLButtonElement>(null);
  const [openedFrom, setOpenedFrom] = useState(selected);

  if (openedFrom !== selected) {
    setOpenedFrom(selected);
    setLooking(false);
  }

  function close(): void {
    setLooking(false);
    requestAnimationFrame(() => lookRef.current?.focus());
  }

  useEffect(() => onJournalSearchFocus(() => setLooking(true)), []);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && looking) close();
      }}
    >
      {headerSlot &&
        createPortal(
          <>
            {selected !== today && (
              <button type="button" className={quietButton} onClick={openJournalToday}>
                {t("journal.today")}
              </button>
            )}
            <button
              ref={lookRef}
              type="button"
              aria-pressed={looking}
              className={quietButton}
              onClick={() => setLooking(!looking)}
            >
              {t("journal.lookBack")}
            </button>
          </>,
          headerSlot,
        )}
      <div className="flex min-h-0 flex-1 flex-col" hidden={looking}>
        <Day store={store} selected={selected} />
      </div>
      {looking && <LookBack store={store} selected={selected} onClose={close} />}
    </div>
  );
}

type Props = {
  store: RendererStore;
  selected: DateKey;
};

function Day({ store, selected }: Props) {
  const t = useT();
  const { entries, byDate } = useEntries(store);
  const recalled = useRecalled(entries, selected);
  const scroller = useScrollTopOn(selected);
  const swipe = useRef<SwipeStart | null>(null);
  const today = useToday();
  const days = sevenDays(selected, today);

  function handleTouchEnd(event: TouchEvent<HTMLElement>): void {
    const touch = event.changedTouches[0];
    if (swipe.current && touch) {
      const step = daySwipeStep(swipe.current, touch.clientX, touch.clientY);
      if (step !== 0) openJournalDayOffset(step);
    }
    swipe.current = null;
  }

  return (
    <div
      ref={scroller}
      className="editor-scroll min-h-0 flex-1 overflow-y-auto px-8 [scrollbar-gutter:stable] max-[899px]:px-4"
    >
      <div className="mx-auto flex min-h-full w-full max-w-[680px] flex-col pb-16">
        <header
          onTouchStart={(event) => {
            const touch = event.touches[0];
            swipe.current = touch ? { x: touch.clientX, y: touch.clientY, edge: null } : null;
          }}
          onTouchEnd={handleTouchEnd}
        >
          <nav
            aria-label={t("journal.days")}
            className="-mx-2.5 mt-6 flex items-center max-[899px]:mt-2 max-[480px]:-mx-2"
          >
            <button
              type="button"
              aria-label={t("journal.previousDay")}
              className={cn(iconButton, "max-[480px]:w-8 max-[480px]:min-w-8")}
              onClick={() => openJournalDayOffset(-1)}
            >
              <ChevronLeftIcon size={16} />
            </button>
            <div className="grid min-w-0 flex-1 grid-cols-7 gap-0.5 max-[480px]:gap-0">
              {days.map((key) => {
                const entry = byDate.get(key);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={dayLabel(key, entry)}
                    aria-current={key === selected ? "date" : undefined}
                    onClick={() => openJournalDay(key)}
                    className={cn(
                      "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent px-0.5 py-2 text-[12px] text-theme-secondary transition-colors duration-150 hover:bg-theme-hover/60 hover:text-foreground focus-visible:bg-theme-hover focus-visible:outline-none max-[480px]:text-[11px]",
                      key > today && "text-theme-dim",
                      key === selected && "bg-theme-hover text-foreground hover:bg-theme-hover",
                    )}
                  >
                    <span>{WEEKDAY().format(parseDateKey(key))}</span>
                    <span
                      className={cn(
                        "text-[15px] tabular-nums max-[480px]:text-[14px]",
                        key === today && "font-semibold text-foreground",
                      )}
                    >
                      {Number(key.slice(8))}
                    </span>
                    <MoodDot
                      mood={entry?.mood ?? null}
                      className={cn(
                        "size-1.5",
                        !entry && "invisible",
                        !entry?.mood && "bg-theme-dim",
                      )}
                    />
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label={t("journal.nextDay")}
              className={cn(iconButton, "max-[480px]:w-8 max-[480px]:min-w-8")}
              onClick={() => openJournalDayOffset(1)}
            >
              <ChevronRightIcon size={16} />
            </button>
          </nav>
          <h1 className="mt-12 mb-0 text-[15px] font-normal text-theme-secondary max-[899px]:mt-6">
            <span className="text-foreground" aria-live="polite">
              {dayHeading(selected, today)}
            </span>
            <span className="ml-2.5">{DAY_OF_YEAR().format(parseDateKey(selected))}</span>
          </h1>
        </header>
        <div className="mt-6 flex-1">
          <EntryEditor store={store} dateKey={selected} />
        </div>
        <footer className="mt-8 flex flex-wrap items-center gap-y-1">
          <MoodRow store={store} dateKey={selected} />
          <span className="ml-auto flex items-center">
            <WordGoal store={store} dateKey={selected} />
            <EntryMenu store={store} dateKey={selected} />
          </span>
        </footer>
        {recalled.length > 0 && (
          <section
            aria-labelledby="journal-on-this-day"
            className="mt-8 border-t border-theme-divider pt-6"
          >
            <h2 id="journal-on-this-day" className="sr-only">
              {t("journal.onThisDay")}
            </h2>
            <ul className="-mx-2.5 m-0 list-none p-0">
              {recalled.map(({ entry, label }) => (
                <li key={entry.noteId}>
                  <button
                    type="button"
                    className={dayRow}
                    onClick={() => openJournalDay(entry.dateKey)}
                  >
                    <span className="w-24 shrink-0 text-theme-secondary">{label}</span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        {entryTitle(entry)}
                        <MoodDot mood={entry.mood} className={cn(!entry.mood && "hidden")} />
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-theme-secondary">
                        {excerptOf(store, entry.noteId)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
