import type {
  JournalDateProblem,
  JournalDateSuggestion,
} from "@skriuw/renderer-core/journal/date-expressions";
import {
  dayDistance,
  formatDayHeading,
  formatMonthTitle,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";
import { dominantMood, type MoodTrend } from "@skriuw/renderer-core/journal/mood-trend";
import type { MoodLevel } from "@skriuw/renderer-core/journal/moods";
import type { ReviewWording } from "@skriuw/renderer-core/journal/review";
import { formatLocale, localDateFormat } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

const monthName = localDateFormat({ month: "long" }, "en");

export function monthTitle(month: MonthKey): string {
  return formatMonthTitle(month, formatLocale("en"));
}

export function dayHeading(key: DateKey, today: DateKey): string {
  return formatDayHeading(
    key,
    today,
    {
      today: t("journal.today"),
      yesterday: t("journal.yesterday"),
      tomorrow: t("journal.tomorrow"),
    },
    formatLocale("en"),
  );
}

/** The Monday-first weekday column labels of a month grid. */
export function weekdayLabels(): readonly string[] {
  return [
    t("journal.mondayShort"),
    t("journal.tuesdayShort"),
    t("journal.wednesdayShort"),
    t("journal.thursdayShort"),
    t("journal.fridayShort"),
    t("journal.saturdayShort"),
    t("journal.sundayShort"),
  ];
}

export function moodLabel(level: MoodLevel): string {
  switch (level) {
    case "great":
      return t("journal.moodGreat");
    case "good":
      return t("journal.moodGood");
    case "neutral":
      return t("journal.moodNeutral");
    case "low":
      return t("journal.moodLow");
    case "rough":
      return t("journal.moodRough");
  }
}

export function moodSummary(trend: MoodTrend): string {
  const dominant = dominantMood(trend);
  if (dominant === null) return t("journal.noMoodsYet");
  const values = { mood: moodLabel(dominant).toLowerCase() };
  if (trend.direction === "up") return t("journal.mostlyUp", values);
  if (trend.direction === "down") return t("journal.mostlyDown", values);
  return trend.direction === "steady"
    ? t("journal.mostlySteady", values)
    : t("journal.mostly", values);
}

/** How long before `dateKey` an "on this day" entry was written. */
export function anniversaryLabel(dateKey: DateKey, entryKey: DateKey): string {
  if (dayDistance(entryKey, dateKey) === 7) return t("journal.weekAgo");
  const years = Number(dateKey.slice(0, 4)) - Number(entryKey.slice(0, 4));
  return entryKey.slice(4) === dateKey.slice(4) && years > 0
    ? t("journal.yearsAgo", { count: years })
    : t("journal.monthAgo");
}

function formatTotal(total: number): string {
  return total.toLocaleString(formatLocale("en"));
}

export function entryCount(total: number): string {
  return t("journal.entryCount", { count: total, total: formatTotal(total) });
}

export function dayCount(total: number): string {
  return t("journal.dayCount", { count: total, total: formatTotal(total) });
}

export function wordCountText(total: number): string {
  return t("journal.wordCount", { count: total, total: formatTotal(total) });
}

export function reviewWording(): ReviewWording {
  return {
    locale: formatLocale("en") ?? "en",
    title: (period, from) =>
      period === "week"
        ? t("journal.reviewWeekTitle", { date: from })
        : t("journal.reviewMonthTitle", { month: from.slice(0, 7) }),
    journal: t("journal.reviewJournal"),
    entries: entryCount,
    words: wordCountText,
    mood: t("journal.reviewMood"),
    moodName: moodLabel,
    days: dayCount,
    completed: t("journal.reviewCompleted"),
    stillOpen: t("journal.reviewStillOpen"),
    nothingWritten: t("journal.reviewNothingWritten"),
    noMoods: t("journal.reviewNoMoods"),
    noTasks: t("journal.reviewNoTasks"),
    nothingDue: t("journal.reviewNothingDue"),
    due: (date) => t("journal.reviewDue", { date }),
    next: (period) =>
      period === "week" ? t("journal.reviewNextWeek") : t("journal.reviewNextMonth"),
  };
}

export function dateProblemText(problem: JournalDateProblem): string {
  switch (problem.code) {
    case "empty":
      return t("journal.dateEmpty");
    case "unrecognised":
      return t("journal.dateUnrecognised", { input: problem.input });
    case "notADate":
      return t("journal.dateNotADate");
    case "tooManyParts":
      return t("journal.dateTooManyParts");
    case "shortYear":
      return t("journal.dateShortYear");
    case "yearOutOfRange":
      return t("journal.dateYearOutOfRange", {
        year: problem.year,
        min: problem.min,
        max: problem.max,
      });
    case "noSuchMonth":
      return t("journal.dateNoSuchMonth", { month: problem.month });
    case "notRealDate":
      return t("journal.dateNotReal", {
        month: monthName().format(new Date(2000, problem.month - 1, 1)),
        day: problem.day,
        year: problem.year,
      });
    case "notMonthDay":
      return t("journal.dateNotMonthDay", {
        text: problem.text,
        min: problem.min,
        max: problem.max,
      });
    case "outOfRange":
      return t("journal.dateOutOfRange", { min: problem.min, max: problem.max });
  }
}

export function dateSuggestionDescription(suggestion: JournalDateSuggestion): string {
  switch (suggestion.expression) {
    case "today":
      return t("journal.suggestToday");
    case "yesterday":
      return t("journal.suggestYesterday");
    case "next week thursday":
      return t("journal.suggestNextThursday");
    case "last friday":
      return t("journal.suggestLastFriday");
    case "3 days ago":
      return t("journal.suggestDaysAgo");
    case "3/12":
      return t("journal.suggestMonthDay");
    case "dec 2025":
      return t("journal.suggestMonth");
    default:
      return suggestion.description;
  }
}
