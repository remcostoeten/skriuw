import type { CalendarRange, CalendarRecord, EventOccurrence } from "../contracts/workspace";

type MonthText = string;

type Chunk = {
  occurrences: readonly EventOccurrence[];
  calendars: readonly CalendarRecord[];
  loadedAt: number;
};

type Dependencies = {
  read: (from: string, to: string, zone: string) => Promise<CalendarRange>;
  zone: () => string;
  onError?: (error: unknown) => void;
  maxMonths?: number;
};

export type CalendarRanges = {
  subscribe: (listener: () => void) => () => void;
  version: () => number;
  ensure: (from: string, to: string) => void;
  occurrences: (from: string, to: string) => readonly EventOccurrence[];
  findOccurrence: (key: string) => EventOccurrence | null;
  calendars: () => readonly CalendarRecord[];
  loaded: (from: string, to: string) => boolean;
  invalidate: () => void;
  dispose: () => void;
};

const EMPTY: readonly EventOccurrence[] = [];

function monthOf(day: string): MonthText {
  return day.slice(0, 7);
}

function nextMonth(month: MonthText): MonthText {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  return index === 12
    ? `${String(year + 1).padStart(4, "0")}-01`
    : `${month.slice(0, 5)}${String(index + 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): MonthText[] {
  const months: MonthText[] = [];
  const last = monthOf(previousDay(to));
  for (let month = monthOf(from); month <= last; month = nextMonth(month)) {
    months.push(month);
    if (months.length > 24) break;
  }
  return months;
}

function previousDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = dayFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatters.set(zone, formatter);
  }
  return formatter;
}

function localDay(utc: number, zone: string): string {
  return dayFormatter(zone).format(new Date(utc));
}

/**
 * @name occurrenceDays
 * @description The first and last local day an occurrence covers. An all-day
 * event ends the day before its end date, and a timed one that ends at
 * midnight ends the day before.
 * @example occurrenceDays(occurrence, "Europe/Amsterdam")
 */
export function occurrenceDays(occurrence: EventOccurrence, zone: string): [string, string] {
  if (occurrence.start.kind === "date" && occurrence.end.kind === "date") {
    const last = previousDay(occurrence.end.date);
    return [occurrence.start.date, last < occurrence.start.date ? occurrence.start.date : last];
  }
  const first = localDay(occurrence.startUtc, zone);
  const end = occurrence.endUtc > occurrence.startUtc ? occurrence.endUtc - 1 : occurrence.startUtc;
  return [first, localDay(end, zone)];
}

/**
 * @name createCalendarRanges
 * @description Keeps the occurrences of whole months in memory, reads a month
 * once and again only after `invalidate`. A read that an invalidate overtook
 * is read again, so an older answer never replaces a newer one.
 * @example const ranges = createCalendarRanges({ read: readCalendarRange, zone: () => "UTC" })
 */
export function createCalendarRanges(dependencies: Dependencies): CalendarRanges {
  const maxMonths = dependencies.maxMonths ?? 24;
  const chunks = new Map<MonthText, Chunk>();
  const inFlight = new Map<MonthText, number>();
  const listeners = new Set<() => void>();
  const memo = new Map<string, readonly EventOccurrence[]>();
  let generation = 0;
  let version = 0;
  let zone = dependencies.zone();
  let disposed = false;
  let latestCalendars: readonly CalendarRecord[] = [];

  function notify(): void {
    version += 1;
    memo.clear();
    for (const listener of listeners) listener();
  }

  function trim(keep: ReadonlySet<MonthText>): void {
    if (chunks.size <= maxMonths) return;
    const oldest = [...chunks.entries()]
      .filter(([month]) => !keep.has(month))
      .sort((left, right) => left[1].loadedAt - right[1].loadedAt);
    for (const [month] of oldest) {
      if (chunks.size <= maxMonths) break;
      chunks.delete(month);
    }
  }

  function load(month: MonthText, keep: ReadonlySet<MonthText>): void {
    if (disposed || inFlight.get(month) === generation) return;
    const started = generation;
    const readZone = zone;
    inFlight.set(month, started);
    dependencies
      .read(`${month}-01`, `${nextMonth(month)}-01`, readZone)
      .then((range) => {
        if (disposed) return;
        if (started !== generation || readZone !== zone) {
          if (inFlight.get(month) === started) inFlight.delete(month);
          load(month, keep);
          return;
        }
        inFlight.delete(month);
        chunks.set(month, {
          occurrences: range.occurrences,
          calendars: range.calendars,
          loadedAt: Date.now(),
        });
        latestCalendars = range.calendars;
        trim(keep);
        notify();
      })
      .catch((error: unknown) => {
        if (inFlight.get(month) === started) inFlight.delete(month);
        dependencies.onError?.(error);
      });
  }

  function checkZone(): void {
    const current = dependencies.zone();
    if (current === zone) return;
    zone = current;
    generation += 1;
    chunks.clear();
    notify();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    ensure(from, to) {
      checkZone();
      const months = monthsBetween(from, to);
      const keep = new Set(months);
      for (const month of months) {
        const chunk = chunks.get(month);
        if (chunk) chunk.loadedAt = Date.now();
        else load(month, keep);
      }
    },
    occurrences(from, to) {
      const key = `${from}/${to}`;
      const cached = memo.get(key);
      if (cached) return cached;
      const seen = new Set<string>();
      const found: EventOccurrence[] = [];
      for (const month of monthsBetween(from, to)) {
        for (const occurrence of chunks.get(month)?.occurrences ?? EMPTY) {
          if (seen.has(occurrence.key)) continue;
          const [first, last] = occurrenceDays(occurrence, zone);
          if (last < from || first >= to) continue;
          seen.add(occurrence.key);
          found.push(occurrence);
        }
      }
      found.sort(
        (left, right) =>
          left.startUtc - right.startUtc ||
          right.endUtc - left.endUtc ||
          left.key.localeCompare(right.key),
      );
      const result = found.length === 0 ? EMPTY : found;
      memo.set(key, result);
      return result;
    },
    findOccurrence(key) {
      for (const chunk of chunks.values()) {
        const found = chunk.occurrences.find((occurrence) => occurrence.key === key);
        if (found) return found;
      }
      return null;
    },
    calendars: () => latestCalendars,
    loaded: (from, to) => monthsBetween(from, to).every((month) => chunks.has(month)),
    invalidate() {
      generation += 1;
      const loaded = [...chunks.keys()];
      const keep = new Set(loaded);
      for (const month of loaded) load(month, keep);
    },
    dispose() {
      disposed = true;
      listeners.clear();
    },
  };
}
