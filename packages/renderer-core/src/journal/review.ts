/**
 * The weekly and monthly review note: what was written, how the days felt and
 * what happened to the tasks, composed from the workspace with no model.
 */

import type { WorkspaceTask } from "../contracts/workspace";
import { dateKeyOf, parseDateKey, shiftDay, weekStart, type DateKey } from "./dates";
import type { JournalEntry } from "./entries";
import { MOOD_LABELS, MOOD_LEVELS, type MoodLevel } from "./moods";

export type ReviewPeriod = "week" | "month";

export type ReviewWording = {
  locale: string;
  title: (period: ReviewPeriod, from: DateKey) => string;
  journal: string;
  entries: (count: number) => string;
  words: (count: number) => string;
  mood: string;
  moodName: (level: MoodLevel) => string;
  days: (count: number) => string;
  completed: string;
  stillOpen: string;
  nothingWritten: string;
  noMoods: string;
  noTasks: string;
  nothingDue: string;
  due: (date: DateKey) => string;
  next: (period: ReviewPeriod) => string;
};

const ENGLISH_REVIEW_WORDING: ReviewWording = {
  locale: "en",
  title: (period, from) =>
    period === "week" ? `Week of ${from} review` : `Month ${from.slice(0, 7)} review`,
  journal: "Journal",
  entries: (count) => counted(count, "entry", "entries"),
  words: (count) => counted(count, "word"),
  mood: "Mood",
  moodName: (level) => MOOD_LABELS[level],
  days: (count) => counted(count, "day"),
  completed: "Completed",
  stillOpen: "Still open",
  nothingWritten: "Nothing written.",
  noMoods: "No moods logged.",
  noTasks: "No tasks completed.",
  nothingDue: "Nothing overdue or due.",
  due: (date) => `due ${date}`,
  next: (period) => `Next ${period}`,
};

type ReviewInput = {
  period: ReviewPeriod;
  today: DateKey;
  entries: readonly JournalEntry[];
  tasks: readonly WorkspaceTask[];
  wording?: ReviewWording;
};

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
export function buildReviewMarkdown({
  period,
  today,
  entries,
  tasks,
  wording = ENGLISH_REVIEW_WORDING,
}: ReviewInput): string {
  const dayLabel = new Intl.DateTimeFormat(wording.locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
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

  return `# ${wording.title(period, from)}

## ${wording.journal}

${wording.entries(inPeriod.length)}, ${wording.words(words)}.

${list(
  inPeriod.map((entry) => {
    const mood = entry.mood ? ` (${wording.moodName(entry.mood).toLowerCase()})` : "";
    return `- ${dayLabel.format(parseDateKey(entry.dateKey))}: ${entry.title}${mood}`;
  }),
  wording.nothingWritten,
)}

## ${wording.mood}

${list(
  moods.map((mood) => `- ${wording.moodName(mood.level)}: ${wording.days(mood.days)}`),
  wording.noMoods,
)}

## ${wording.completed}

${list(
  completed.map((task) => `- ${task.title}`),
  wording.noTasks,
)}

## ${wording.stillOpen}

${list(
  open.map((task) => `- ${task.title} (${wording.due(task.dueDate ?? from)})`),
  wording.nothingDue,
)}

## ${wording.next(period)}

- 
`;
}
