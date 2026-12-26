import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { daysLate, type DueQuickPick } from "@skriuw/renderer-core/tasks/due-dates";
import type { TaskGroup, TaskRow } from "@skriuw/renderer-core/tasks/rows";
import { dueLabel } from "@/shared/i18n/task-text";
import { t } from "@/shared/i18n/translate";

/** The label a row shows for its date, as `dueText` words it in English. */
export function rowDueText(row: TaskRow, today: DateKey): string {
  if (row.dueDate === null) return t("tasks.addDate");
  const late = row.done ? 0 : daysLate(row.dueDate, today);
  if (late > 0) return t("tasks.daysLate", { count: late });
  return dueLabel(row.dueDate, today);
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
