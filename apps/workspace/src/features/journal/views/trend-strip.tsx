import { memo, useMemo } from "react";
import { useToday } from "@/shared/format/use-today";
import { cn } from "@/shared/styling/class-names";
import {
  MOOD_TREND_SPAN,
  moodBarLevel,
  moodTrend,
  moodTrendSummary,
} from "@skriuw/renderer-core/journal/mood-trend";
import type { JournalEntry } from "@skriuw/renderer-core/journal/entries";
import { openJournalDay } from "../navigation";
import { MOOD_FILL, dayLabel, shortDate } from "./parts";

type Props = {
  entries: readonly JournalEntry[];
};

export const TrendStrip = memo(function TrendStrip({ entries }: Props) {
  const today = useToday();
  const trend = useMemo(() => moodTrend(entries, today), [entries, today]);
  const byDate = useMemo(() => new Map(entries.map((entry) => [entry.dateKey, entry])), [entries]);
  return (
    <figure className="m-0">
      <div
        role="group"
        aria-label={`Mood, last ${MOOD_TREND_SPAN} days`}
        className="flex h-12 items-end"
      >
        {trend.days.map(({ dateKey, mood, hasEntry }) => (
          <button
            key={dateKey}
            type="button"
            aria-label={dayLabel(dateKey, byDate.get(dateKey))}
            title={shortDate(dateKey)}
            onClick={() => openJournalDay(dateKey)}
            className="group flex h-full min-w-0 flex-1 cursor-pointer items-end border-0 bg-transparent px-[1.5px] focus-visible:outline-none"
          >
            <span
              className={cn(
                "w-full rounded-sm opacity-80 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100",
                mood !== null ? MOOD_FILL[mood] : hasEntry ? "bg-theme-dim" : "bg-theme-divider",
              )}
              style={{
                height: mood === null ? (hasEntry ? "12%" : "1px") : `${moodBarLevel(mood) * 100}%`,
              }}
            />
          </button>
        ))}
      </div>
      <figcaption className="mt-2 text-[12px] text-theme-secondary">
        {moodTrendSummary(trend)}. Last {MOOD_TREND_SPAN} days.
      </figcaption>
    </figure>
  );
});
