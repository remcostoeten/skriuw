import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import {
  daysLate,
  dueBucket,
  formatDueLabel,
  type DueQuickPick,
} from "@skriuw/renderer-core/tasks/due-dates";
import { parseRecurrence } from "@skriuw/renderer-core/tasks/recurrence";
import type { TaskGroup, TaskRow } from "@skriuw/renderer-core/tasks/rows";
import { longDate } from "@/features/journal/text";
import { formatLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

export function dueLabel(dueDate: DateKey, today: DateKey): string {
  return formatDueLabel(dueDate, today, {
    today: t("tasks.today"),
    tomorrow: t("tasks.tomorrow"),
    yesterday: t("tasks.yesterday"),
    locale: formatLocale("en") ?? "en",
  });
}

/** The label a row shows for its date, as `dueText` words it in English. */
export function rowDueText(row: TaskRow, today: DateKey): string {
  if (row.dueDate === null) return t("tasks.addDate");
  const late = row.done ? 0 : daysLate(row.dueDate, today);
  if (late > 0) return t("tasks.daysLate", { count: late });
  return dueLabel(row.dueDate, today);
}

export function dueDescription(dueDate: DateKey, done: boolean, today: DateKey): string {
  const date = longDate(dueDate);
  return dueBucket(dueDate, done, today) === "overdue"
    ? t("tasks.overdueDue", { date })
    : t("tasks.due", { date });
}

export function recurrenceLabel(recurrence: string): string {
  const rule = parseRecurrence(recurrence);
  if (rule === null) return recurrence;
  if (rule.kind === "weekday") return t("tasks.weekdays");
  const count = rule.count;
  switch (rule.unit) {
    case "day":
      return count === 1 ? t("tasks.daily") : t("tasks.everyDays", { count });
    case "week":
      return count === 1 ? t("tasks.weekly") : t("tasks.everyWeeks", { count });
    case "month":
      return count === 1 ? t("tasks.monthly") : t("tasks.everyMonths", { count });
    case "year":
      return count === 1 ? t("tasks.yearly") : t("tasks.everyYears", { count });
  }
}

export function quickPickLabel(pick: DueQuickPick): string {
  switch (pick.label) {
    case "Today":
      return t("tasks.today");
    case "Tomorrow":
      return t("tasks.tomorrow");
    case "This weekend":
      return t("tasks.thisWeekend");
    case "Next week":
      return t("tasks.nextWeek");
    default:
      return pick.label;
  }
}

/** The group with its ledger heading in the active language. Note groups keep the note's title. */
export function localizeTaskGroup(group: TaskGroup): TaskGroup {
  switch (group.kind) {
    case "overdue":
      return { ...group, title: t("tasks.overdueGroup") };
    case "today":
      return { ...group, title: t("tasks.today") };
    case "upcoming":
      return { ...group, title: t("tasks.upcomingGroup") };
    case "none":
      return { ...group, title: t("tasks.noDate") };
    case "detached":
      return { ...group, title: t("tasks.detached") };
    case "completed":
      return { ...group, title: t("tasks.completed") };
    case "note":
      return group;
  }
}
