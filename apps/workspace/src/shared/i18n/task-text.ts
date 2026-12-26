import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { dueBucket, formatDueLabel } from "@skriuw/renderer-core/tasks/due-dates";
import { parseRecurrence } from "@skriuw/renderer-core/tasks/recurrence";
import { longDate } from "@/shared/i18n/dates";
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
