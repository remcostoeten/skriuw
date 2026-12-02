import { dayDistance, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { JournalEntry } from "@skriuw/renderer-core/journal/entries";

export type StreamItem =
  | { type: "day"; key: DateKey; entry: JournalEntry | null }
  | { type: "gap"; key: string; days: DateKey[]; total: number };

export type StreamRange = { from: number; to: number };

export const STREAM_STEP = 12;

const GAP_DAYS = 7;

/**
 * @name streamItems
 * @description Every day in the stream, newest first, from entries already in
 * that order. Pinned days appear even
 * without an entry. With gaps on, a run of days without an entry becomes one
 * item that names at most its seven newest days.
 *
 * @example
 * const items = streamItems(entries, [todayKey()], true);
 */
export function streamItems(
  entries: readonly JournalEntry[],
  pinned: readonly DateKey[],
  showGaps: boolean,
): StreamItem[] {
  const byDate = new Map<DateKey, JournalEntry | null>(
    entries.map((entry) => [entry.dateKey, entry]),
  );
  const keys = [...byDate.keys()];
  for (const key of pinned) {
    if (byDate.has(key)) continue;
    byDate.set(key, null);
    const older = keys.findIndex((candidate) => candidate < key);
    keys.splice(older < 0 ? keys.length : older, 0, key);
  }
  return keys.flatMap((key, index): StreamItem[] => {
    const day: StreamItem = { type: "day", key, entry: byDate.get(key) ?? null };
    const next = keys[index + 1];
    if (!showGaps || next === undefined) return [day];
    const total = dayDistance(next, key) - 1;
    if (total < 1) return [day];
    const days = Array.from({ length: Math.min(total, GAP_DAYS) }, (_, step) =>
      shiftDay(key, -step - 1),
    );
    return [day, { type: "gap", key: `gap-${key}`, days, total }];
  });
}

/**
 * @name rangeShowing
 * @description The rendered range to use so the item at `index` is in it. A
 * range that already holds the item is returned unchanged.
 *
 * @example
 * setRange((range) => rangeShowing(range, items.findIndex(isTarget)));
 */
export function rangeShowing(range: StreamRange, index: number): StreamRange {
  if (index < 0 || (index >= range.from && index < range.to)) return range;
  return { from: Math.max(0, index - STREAM_STEP), to: index + STREAM_STEP };
}
