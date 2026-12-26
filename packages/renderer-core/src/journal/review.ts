/**
 * The weekly and monthly review note: what was written, how the days felt and
 * what happened to the tasks, composed from the workspace with no model.
 */

import type { WorkspaceTask } from "../contracts/workspace";
import { dateKeyOf, parseDateKey, shiftDay, weekStart, type DateKey } from "./dates";
import type { JournalEntry } from "./entries";
import { MOOD_LABELS, MOOD_LEVELS } from "./moods";

export type ReviewPeriod = "week" | "month";

type ReviewInput = {
  period: ReviewPeriod;
  today: DateKey;
  entries: readonly JournalEntry[];
  tasks: readonly WorkspaceTask[];
};

const dayLabel = new Intl.DateTimeFormat("en", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

function periodStart(period: ReviewPeriod, today: DateKey): DateKey {
  return period === "week" ? weekStart(today) : `${today.slice(0, 7)}-01`;
}

function periodEnd(period: ReviewPeriod, start: DateKey): DateKey {
  if (period === "week") return shiftDay(start, 6);
  const first = parseDateKey(start);
  return dateKeyOf(new Date(first.getFullYear(), first.getMonth() + 1, 0));
}

function counted(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function list(lines: readonly string[], empty: string): string {
  return lines.length > 0 ? lines.join("\n") : empty;
}

/**
 * @name buildReviewMarkdown
 * @description The Markdown of a review of the week or month holding `today`.
 * A completed task counts in the period it was last changed in.
 *
 * @example
 * const markdown = buildReviewMarkdown({ period: "week", today, entries, tasks });
 */
export function buildReviewMarkdown({ period, today, entries, tasks }: ReviewInput): string {
  const from = periodStart(period, today);
  const to = periodEnd(period, from);
  const inPeriod = entries
    .filter((entry) => entry.dateKey >= from && entry.dateKey <= to)
    .sort((left, right) => left.dateKey.localeCompare(right.dateKey));
  const words = inPeriod.reduce((total, entry) => total + entry.wordCount, 0);
  const moods = MOOD_LEVELS.map((level) => ({
    level,
    days: inPeriod.filter((entry) => entry.mood === level).length,
  })).filter((mood) => mood.days > 0);
  const completed = tasks.filter((task) => {
    if (task.status !== "done") return false;
    const changed = dateKeyOf(new Date(task.updatedAt));
    return changed >= from && changed <= to;
  });
  const open = tasks.filter(
    (task) => task.status !== "done" && task.dueDate !== null && task.dueDate <= to,
  );
  const title = period === "week" ? `Week of ${from}` : `Month ${from.slice(0, 7)}`;

  return `# ${title} review

## Journal

${counted(inPeriod.length, "entry", "entries")}, ${counted(words, "word")}.

${list(
  inPeriod.map((entry) => {
    const mood = entry.mood ? ` (${MOOD_LABELS[entry.mood].toLowerCase()})` : "";
    return `- ${dayLabel.format(parseDateKey(entry.dateKey))}: ${entry.title}${mood}`;
  }),
  "Nothing written.",
)}

## Mood

${list(
  moods.map((mood) => `- ${MOOD_LABELS[mood.level]}: ${counted(mood.days, "day")}`),
  "No moods logged.",
)}

## Completed

${list(
  completed.map((task) => `- ${task.title}`),
  "No tasks completed.",
)}

## Still open

${list(
  open.map((task) => `- ${task.title} (due ${task.dueDate})`),
  "Nothing overdue or due.",
)}

## Next ${period}

- 
`;
}
