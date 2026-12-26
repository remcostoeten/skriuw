import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DOMSerializer } from "prosemirror-model";
import { type DateKey, type MonthKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { productSchema, isReadableDocument, parseStoredDocument } from "@/features/editor/schema";
import { isNoteSealed } from "@/features/lock/lock";
import { useToday } from "@/shared/format/use-today";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { flushPendingWork } from "@/store/pending-work";
import { ensureJournalEntry } from "../actions";
import { EntryMenu, MoodMenu, WordGoal } from "../entry/controls";
import { EntryEditor } from "../entry/entry-editor";
import { groupEntriesByMonth } from "@skriuw/renderer-core/journal/totals";
import { MOOD_LEVELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { MOOD_OPTIONS } from "../model";
import { type JournalEntry } from "@skriuw/renderer-core/journal/entries";
import { openJournalDay } from "../navigation";
import { dayCount, dayHeading, entryCount, monthTitle, wordCountText } from "../text";
import { longDate } from "@/shared/i18n/dates";
import { FindField, useFind } from "./find";
import { useEntries, useRecalled, useTotals } from "./hooks";
import { MoodDot, quietButton, shortDate, type JournalViewProps } from "./parts";
import { STREAM_STEP, rangeShowing, streamItems, type StreamRange } from "./stream-items";
import { TrendStrip } from "./trend-strip";

const serializer = DOMSerializer.fromSchema(productSchema);
const readingFragments = new WeakMap<object, DocumentFragment>();

function readingFragment(documentJson: unknown): Node {
  if (!documentJson || typeof documentJson !== "object") {
    return document.createDocumentFragment();
  }
  let fragment = readingFragments.get(documentJson);
  if (!fragment) {
    if (!isReadableDocument(documentJson)) {
      const notice = document.createElement("p");
      notice.textContent = t("journal.needsNewerVersion");
      return notice;
    }
    fragment = document.createDocumentFragment();
    serializer.serializeFragment(parseStoredDocument(documentJson).content, undefined, fragment);
    readingFragments.set(documentJson, fragment);
  }
  return fragment.cloneNode(true);
}
const TOP_GAP = 32;

type Point = { top: number; caret: { x: number; y: number } | null };

type Scroll = { key: DateKey; point: Point | null };

function reportRejection(error: unknown): void {
  console.error("saving the journal entry rejected", error);
}

function placeCaret(editor: HTMLElement, x: number, y: number): void {
  const selection = document.getSelection();
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) {
    if (editor.contains(position.offsetNode)) {
      selection?.collapse(position.offsetNode, position.offset);
    }
    return;
  }
  // Older WebKit has only caretRangeFromPoint.
  const range = document.caretRangeFromPoint?.(x, y);
  if (range && editor.contains(range.startContainer)) {
    selection?.collapse(range.startContainer, range.startOffset);
  }
}

export function StreamView({ store, selected, headerSlot }: JournalViewProps) {
  const t = useT();
  const today = useToday();
  const { entries, byDate: entryDates, tags } = useEntries(store);
  const totals = useTotals(store, entries);
  const { query, setQuery, text, matches, day } = useFind(store, selected);
  const [mood, setMood] = useState<MoodLevel | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [open, setOpen] = useState<DateKey | null>(selected);
  const [editing, setEditing] = useState<DateKey>(selected);
  const [seen, setSeen] = useState(selected);
  const [scroll, setScroll] = useState<Scroll | null>({ key: selected, point: null });
  const [range, setRange] = useState<StreamRange>({ from: 0, to: STREAM_STEP });
  const [host] = useState(() => document.createElement("div"));
  const scroller = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const heightBefore = useRef<number | null>(null);
  const filtered = text.length > 0 || mood !== null || tag !== null;
  const shown = useMemo(
    () =>
      matches.filter(
        (entry) =>
          (mood === null || entry.mood === mood) && (tag === null || entry.tagIds.includes(tag)),
      ),
    [matches, mood, tag],
  );
  const openIsListed = open === null || entryDates.has(open);
  const pinnedOpen = openIsListed ? null : open;
  const pinned = useMemo(
    () => (pinnedOpen === null ? [today] : [today, pinnedOpen]),
    [today, pinnedOpen],
  );
  const items = useMemo(
    () => streamItems(shown, filtered ? [] : pinned, !filtered),
    [shown, filtered, pinned],
  );
  const target = scroll?.key;
  const visibleRange = useMemo(
    () =>
      target === undefined
        ? range
        : rangeShowing(
            range,
            items.findIndex((item) => item.key === target),
          ),
    [range, items, target],
  );
  const visible = items.slice(visibleRange.from, visibleRange.to);
  const months = useMemo(
    () =>
      groupEntriesByMonth(shown).flatMap(({ month, entries: group }) =>
        group[0] ? [{ month, key: group[0].dateKey }] : [],
      ),
    [shown],
  );
  const tagName = tags.find(({ id }) => id === tag)?.name;

  if (seen !== selected) {
    setSeen(selected);
    if (open !== selected) {
      setOpen(selected);
      setEditing(selected);
      setScroll({ key: selected, point: null });
    }
  }

  useLayoutEffect(() => {
    const root = scroller.current;
    if (root && heightBefore.current !== null) {
      root.scrollTop += root.scrollHeight - heightBefore.current;
    }
    heightBefore.current = null;
  }, [visibleRange.from]);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (!record.isIntersecting) continue;
          if (record.target === below.current && visibleRange.to < items.length) {
            setRange({ ...visibleRange, to: visibleRange.to + STREAM_STEP });
          } else if (record.target === above.current && visibleRange.from > 0) {
            heightBefore.current = root.scrollHeight;
            setRange({ ...visibleRange, from: Math.max(0, visibleRange.from - STREAM_STEP) });
          }
        }
      },
      { root, rootMargin: "800px 0px" },
    );
    if (above.current) observer.observe(above.current);
    if (below.current) observer.observe(below.current);
    return () => observer.disconnect();
  }, [visibleRange, items.length]);

  // NoteEditor restores the scroll position in its own effect, so this runs after it.
  useEffect(() => {
    const root = scroller.current;
    if (!root || scroll === null) return;
    const element = root.querySelector<HTMLElement>(`[data-day="${scroll.key}"]`);
    if (!element) return;
    const { point } = scroll;
    const top = point?.top ?? root.getBoundingClientRect().top + TOP_GAP;
    root.scrollTop += element.getBoundingClientRect().top - top;
    setRange(visibleRange);
    setScroll(null);
    if (!point) return;
    const editor = element.querySelector<HTMLElement>(
      ".ProseMirror[contenteditable=true], .cm-content",
    );
    editor?.focus({ preventScroll: true });
    if (editor && point.caret) {
      const moved = element.getBoundingClientRect().top - point.top;
      placeCaret(editor, point.caret.x, point.caret.y + moved);
    }
  }, [scroll, visibleRange]);

  const edit = useCallback(
    (key: DateKey, point: Point | null) => {
      void flushPendingWork().catch(reportRejection);
      if (point !== null) ensureJournalEntry(store, key);
      setOpen(key);
      setEditing(key);
      setScroll({ key, point });
      openJournalDay(key);
    },
    [store],
  );

  const closeEditor = useCallback((key: DateKey) => {
    void flushPendingWork().catch(reportRejection);
    setOpen(null);
    requestAnimationFrame(() =>
      scroller.current
        ?.querySelector<HTMLElement>(`[data-day="${key}"] [data-read]`)
        ?.focus({ preventScroll: true }),
    );
  }, []);

  function clearFilters(): void {
    setQuery("");
    setMood(null);
    setTag(null);
  }

  function jump(key: DateKey): void {
    clearFilters();
    edit(key, null);
  }

  const show = useCallback((key: DateKey) => setScroll({ key, point: null }), []);

  return (
    <>
      {headerSlot &&
        createPortal(
          <>
            <FindField
              value={query}
              onChange={setQuery}
              hint={text ? entryCount(shown.length) : ""}
              onEnter={() => {
                if (day !== null) jump(day);
                else if (text && shown[0]) jump(shown[0].dateKey);
              }}
              className="w-56 max-[899px]:w-0 max-[899px]:flex-1"
            />
            {day !== null && (
              <button type="button" className={quietButton} onClick={() => jump(day)}>
                {t("journal.goToDay", { day: shortDate(day) })}
              </button>
            )}
            <span className="ml-auto flex items-center gap-1">
              {filtered && (
                <button type="button" className={quietButton} onClick={clearFilters}>
                  {t("journal.clear")}
                </button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-pressed={mood !== null} className={quietButton}>
                    {mood === null ? t("journal.mood") : MOOD_OPTIONS[mood].label}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {MOOD_LEVELS.map((level) => (
                    <DropdownMenuCheckboxItem
                      key={level}
                      checked={mood === level}
                      onSelect={() => setMood(mood === level ? null : level)}
                    >
                      <MoodDot mood={level} />
                      {MOOD_OPTIONS[level].label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-pressed={tag !== null} className={quietButton}>
                    {tagName ? `#${tagName}` : t("journal.tag")}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {tags.map(({ id, name, entryCount }) => (
                    <DropdownMenuCheckboxItem
                      key={id}
                      checked={tag === id}
                      onSelect={() => setTag(tag === id ? null : id)}
                    >
                      #{name}
                      <span className="ml-auto pl-4 text-theme-dim">{entryCount}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="button" className={quietButton} onClick={() => jump(today)}>
                {t("journal.today")}
              </button>
            </span>
          </>,
          headerSlot,
        )}
      {createPortal(
        <EntryEditor store={store} dateKey={editing} onLeave={() => closeEditor(editing)} />,
        host,
      )}
      <div className="flex min-h-0 flex-1">
        <div
          ref={scroller}
          data-journal-scroller=""
          className="editor-scroll min-w-0 flex-1 overflow-y-auto px-8 [overflow-anchor:none] max-[899px]:px-4"
        >
          <div className="mx-auto max-w-[840px] pt-8 pb-[50vh]">
            <div ref={above} />
            {visible.map((item) =>
              item.type === "gap" ? (
                <Gap key={item.key} days={item.days} total={item.total} onOpen={edit} />
              ) : (
                <DayBlock
                  key={item.key}
                  store={store}
                  dateKey={item.key}
                  today={today}
                  noteId={item.entry?.noteId ?? null}
                  mood={item.entry?.mood ?? null}
                  host={open === item.key ? host : null}
                  onOpen={edit}
                  onClose={closeEditor}
                />
              ),
            )}
            <div ref={below} />
            {items.length === 0 && (
              <p className="text-[13px] text-theme-secondary">{t("journal.noFilterMatches")}</p>
            )}
          </div>
        </div>
        <StreamAside months={months} entries={entries} totals={totals} onShow={show} />
      </div>
    </>
  );
}

type StreamAsideProps = {
  months: readonly { month: MonthKey; key: DateKey }[];
  entries: readonly JournalEntry[];
  totals: ReturnType<typeof useTotals>;
  onShow: (key: DateKey) => void;
};

const StreamAside = memo(function StreamAside({
  months,
  entries,
  totals,
  onShow,
}: StreamAsideProps) {
  const t = useT();
  return (
    <aside
      aria-label={t("journal.monthsAndTotals")}
      className="flex w-[220px] shrink-0 flex-col overflow-y-auto px-4 pt-8 pb-8 max-[1099px]:hidden"
    >
      <nav aria-label={t("journal.months")} className="flex flex-col">
        {months.map(({ month, key }) => (
          <button
            key={key}
            type="button"
            className={cn(quietButton, "h-7 justify-start")}
            onClick={() => onShow(key)}
          >
            {monthTitle(month)}
          </button>
        ))}
      </nav>
      <div className="mt-8 px-2.5">
        <TrendStrip entries={entries} />
        <p className="mt-4 mb-0 text-[12px] leading-relaxed text-theme-secondary">
          {t("journal.entriesAndWords", {
            entries: entryCount(totals.entries),
            words: wordCountText(totals.words),
          })}
          <br />
          {t("journal.streak", { streak: dayCount(totals.streak) })}
          {totals.goalDays !== null && (
            <>
              <br />
              {t("journal.wordGoalMet", {
                goalDays: dayCount(totals.goalDays),
                inARow: totals.goalStreak ?? 0,
              })}
            </>
          )}
        </p>
      </div>
    </aside>
  );
});

type GapProps = {
  days: DateKey[];
  total: number;
  onOpen: (key: DateKey, point: Point) => void;
};

function Gap({ days, total, onOpen }: GapProps) {
  const t = useT();
  return (
    <div className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-8 py-2 text-[12px] text-theme-dim max-[899px]:grid-cols-1">
      <span className="py-1.5">{t("journal.daysWithoutEntry", { days: dayCount(total) })}</span>
      <div className="-ml-2.5 flex flex-wrap max-[899px]:hidden">
        {days.map((key) => (
          <button
            key={key}
            type="button"
            aria-label={t("journal.writeAbout", { date: longDate(key) })}
            className={cn(quietButton, "h-7 text-[12px] text-theme-dim")}
            onClick={(event) =>
              onOpen(key, { top: event.currentTarget.getBoundingClientRect().top, caret: null })
            }
          >
            {shortDate(key)}
          </button>
        ))}
        {total > days.length && (
          <span className="py-1.5">{t("journal.andMore", { count: total - days.length })}</span>
        )}
      </div>
    </div>
  );
}

type DayBlockProps = {
  store: RendererStore;
  dateKey: DateKey;
  today: DateKey;
  noteId: string | null;
  mood: MoodLevel | null;
  host: HTMLElement | null;
  onOpen: (key: DateKey, point: Point) => void;
  onClose: (key: DateKey) => void;
};

const DayBlock = memo(function DayBlock({
  store,
  dateKey,
  today,
  noteId,
  mood,
  host,
  onOpen,
  onClose,
}: DayBlockProps) {
  const t = useT();
  const open = host !== null;
  const ref = useRef<HTMLElement>(null);
  const long = longDate(dateKey);

  function openAt(caret: Point["caret"]): void {
    onOpen(dateKey, { top: ref.current?.getBoundingClientRect().top ?? 0, caret });
  }

  const attachHost = useCallback(
    (node: HTMLElement | null) => {
      if (node && host) node.append(host);
    },
    [host],
  );

  return (
    <article
      ref={ref}
      data-day={dateKey}
      aria-label={long}
      className={cn(
        "grid grid-cols-[132px_minmax(0,1fr)] gap-x-8 border-t border-theme-divider py-8 first-of-type:border-t-0 first-of-type:pt-0 max-[899px]:grid-cols-1 max-[899px]:gap-y-3",
        !open && "[contain:layout_style]",
      )}
      onKeyDown={(event) => {
        if (open && event.key === "Escape" && !event.defaultPrevented) onClose(dateKey);
      }}
    >
      <div className="self-start min-[900px]:sticky min-[900px]:top-8">
        <h2 className="m-0 text-[13px] leading-6 font-medium text-foreground">
          {dayHeading(dateKey, today)}
        </h2>
        <p className="m-0 text-[12px] text-theme-secondary">
          {shortDate(dateKey)}
          {` ${dateKey.slice(0, 4)}`.repeat(
            shortDate(dateKey).includes(dateKey.slice(0, 4)) ? 0 : 1,
          )}
        </p>
        {open ? (
          <div className="mt-2 max-[899px]:flex max-[899px]:flex-wrap max-[899px]:items-center">
            <div>
              <MoodMenu store={store} dateKey={dateKey} />
            </div>
            <div className="min-[900px]:-ml-1.5">
              <WordGoal store={store} dateKey={dateKey} />
            </div>
            <div className="-ml-2 flex">
              <EntryMenu store={store} dateKey={dateKey} />
            </div>
            <Recall store={store} dateKey={dateKey} />
          </div>
        ) : (
          mood && (
            <p className="mt-2 mb-0 flex items-center gap-2 text-[12px] text-theme-secondary">
              <MoodDot mood={mood} />
              {MOOD_OPTIONS[mood].label}
            </p>
          )
        )}
      </div>
      {open ? (
        <div key="editor" ref={attachHost} className="max-w-[72ch] [--entry-min:8rem]" />
      ) : (
        <div
          key="reading"
          role="button"
          tabIndex={0}
          data-read
          aria-label={
            noteId ? t("journal.editDate", { date: long }) : t("journal.writeAbout", { date: long })
          }
          className="max-w-[72ch] cursor-text focus-visible:bg-theme-hover/40 focus-visible:outline-none"
          onClick={(event) => {
            if (getSelection()?.isCollapsed !== false)
              openAt({ x: event.clientX, y: event.clientY });
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            openAt(null);
          }}
        >
          {noteId === null ? (
            <p className="m-0 text-theme-dim">{t("journal.writeAboutThisDay")}</p>
          ) : (
            <Reading store={store} noteId={noteId} />
          )}
        </div>
      )}
    </article>
  );
});

type RecallProps = {
  store: RendererStore;
  dateKey: DateKey;
};

function Recall({ store, dateKey }: RecallProps) {
  const t = useT();
  const { entries } = useEntries(store);
  const recalled = useRecalled(entries, dateKey);
  return (
    <ul
      aria-label={t("journal.onThisDay")}
      className="-ml-2.5 mt-2 mb-0 flex list-none flex-col p-0 max-[899px]:w-full max-[899px]:flex-row max-[899px]:flex-wrap max-[899px]:mt-0"
    >
      {recalled.map(({ entry, label }) => (
        <li key={entry.noteId}>
          <button
            type="button"
            title={entry.title}
            className={cn(quietButton, "h-7 text-[12px]")}
            onClick={() => openJournalDay(entry.dateKey)}
          >
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}

type ReadingProps = {
  store: RendererStore;
  noteId: string;
};

const Reading = memo(function Reading({ store, noteId }: ReadingProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const selectRecord = useCallback((state: RendererState) => state.documents.get(noteId), [noteId]);
  const selectSealed = useCallback((state: RendererState) => isNoteSealed(state, noteId), [noteId]);
  const record = useRendererSelector(store, selectRecord);
  const sealed = useRendererSelector(store, selectSealed);
  const empty = (record?.wordCount ?? 0) === 0;
  useLayoutEffect(() => {
    if (!ref.current || !record || sealed) return;
    ref.current.replaceChildren(readingFragment(record.documentJson));
  }, [record, sealed, empty, t]);
  if (sealed) return <p className="m-0 text-theme-dim">{t("journal.entryLocked")}</p>;
  if (empty) return <p className="m-0 text-theme-dim">{t("journal.writeAboutThisDay")}</p>;
  return (
    <div className="prosemirror-host pointer-events-none" inert>
      <div ref={ref} className="ProseMirror !min-h-0 [&>h1:first-child]:!mt-0" />
    </div>
  );
});
