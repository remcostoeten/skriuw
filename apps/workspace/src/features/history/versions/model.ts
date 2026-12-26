import type { RendererState } from "@skriuw/renderer-core/store/types";
import type { HistoryHeader } from "@skriuw/renderer-core/contracts/workspace";
import { localDateFormat } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

export type VersionListItem = {
  versionId: string;
  createdAt: number;
  summary: string;
  additions: number | null;
  deletions: number | null;
  wordCount: number | null;
  /**
   * Words gained or lost against the previous revision. Null on the oldest
   * revision, and on any revision captured before word counts were recorded.
   */
  wordDelta: number | null;
};

export function projectVersionList(
  headers: readonly HistoryHeader[] | null | undefined,
): VersionListItem[] {
  if (!headers || headers.length === 0) {
    return [];
  }
  const ordered = [...headers].sort((left, right) => right.createdAt - left.createdAt);
  return ordered.map((header, index) => {
    const wordCount = header.wordCount ?? null;
    const previous = ordered[index + 1]?.wordCount ?? null;
    return {
      versionId: header.versionId,
      createdAt: header.createdAt,
      summary: header.summary,
      additions: header.additions ?? null,
      deletions: header.deletions ?? null,
      wordCount,
      wordDelta: wordCount === null || previous === null ? null : wordCount - previous,
    };
  });
}

export type VersionRow =
  | { kind: "group"; key: string; label: string; count: number }
  | { kind: "version"; key: string; index: number; item: VersionListItem };

const clockFormatter = localDateFormat({ timeStyle: "short" });
const stampFormatter = localDateFormat({
  dateStyle: "medium",
  timeStyle: "short",
});

/** The wall-clock time a revision was captured, e.g. `22:34`. */
export function formatVersionClock(timestamp: number): string {
  return clockFormatter().format(new Date(timestamp));
}

/** The full date and time a revision was captured, for tooltips. */
export function formatVersionTimestamp(timestamp: number): string {
  return stampFormatter().format(new Date(timestamp));
}

const weekdayFormatter = localDateFormat({ weekday: "long" });
const monthDayFormatter = localDateFormat({ month: "short", day: "numeric" });
const monthDayYearFormatter = localDateFormat({
  month: "short",
  day: "numeric",
  year: "numeric",
});

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayLabel(dayStart: number, todayStart: number): string {
  const days = Math.round((todayStart - dayStart) / 86_400_000);
  if (days === 0) {
    return t("history.today");
  }
  if (days === 1) {
    return t("history.yesterday");
  }
  const date = new Date(dayStart);
  if (days < 7) {
    return weekdayFormatter().format(date);
  }
  return date.getFullYear() === new Date(todayStart).getFullYear()
    ? monthDayFormatter().format(date)
    : monthDayYearFormatter().format(date);
}

/**
 * @name formatVersionDay
 * @description The ledger day a revision belongs to, e.g. `Today`,
 * `Yesterday`, a weekday within the last week, or a short date.
 *
 * @example
 * formatVersionDay(version.createdAt); // "Yesterday"
 */
export function formatVersionDay(timestamp: number, now: number = Date.now()): string {
  return dayLabel(startOfDay(timestamp), startOfDay(now));
}

/**
 * Flattens a newest-first version list into virtualizer rows, inserting a
 * sticky day header before the first revision captured on each calendar day.
 */
export function groupVersionRows(
  versions: readonly VersionListItem[],
  now: number = Date.now(),
): VersionRow[] {
  const todayStart = startOfDay(now);
  const rows: VersionRow[] = [];
  let currentDay: number | null = null;
  let currentHeader: Extract<VersionRow, { kind: "group" }> | null = null;

  versions.forEach((item, index) => {
    const day = startOfDay(item.createdAt);
    if (day !== currentDay) {
      currentDay = day;
      currentHeader = {
        kind: "group",
        key: `day-${day}`,
        label: dayLabel(day, todayStart),
        count: 0,
      };
      rows.push(currentHeader);
    }
    if (currentHeader) {
      currentHeader.count += 1;
    }
    rows.push({ kind: "version", key: item.versionId, index, item });
  });

  return rows;
}

/**
 * @name readableHistoryHeaders
 * @description The versions of a note this session may show. A sealed note has
 * none: revisions recorded before it was locked hold its text in plain form.
 *
 * @example
 * projectVersionList(readableHistoryHeaders(state, noteId));
 */
export function readableHistoryHeaders(state: RendererState, noteId: string | null) {
  if (noteId === null || (state.documents.get(noteId)?.sealed ?? null) !== null) return null;
  return state.historyHeaders.get(noteId) ?? null;
}
