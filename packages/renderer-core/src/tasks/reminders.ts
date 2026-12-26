import type { WorkspaceTask } from "../contracts/workspace";
import { isDueDate } from "./due-dates";

export const DEFAULT_REMINDER_TIME = "09:00";

export type DueTaskReminder = {
  id: string;
  task: WorkspaceTask;
  at: number;
};

/**
 * @name isReminderTime
 * @description Whether a string is a 24 hour `HH:MM` clock time.
 *
 * @example
 * isReminderTime("09:30"); // true
 */
export function isReminderTime(value: string): boolean {
  // Two digit hours 00 to 23, a colon, two digit minutes 00 to 59.
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function momentOf(dueDate: string, time: string): number {
  const [year, month, day] = dueDate.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(year!, month! - 1, day!, hours!, minutes!).getTime();
}

/**
 * @name dueTaskReminders
 * @description The open tasks whose reminder moment falls after `after` and at
 * or before `upto`, earliest first, in the device's local time. A reminder
 * needs a due date and must be switched on.
 *
 * @example
 * dueTaskReminders(store.getState().tasks.values(), lastCheck, Date.now());
 */
export function dueTaskReminders(
  tasks: Iterable<WorkspaceTask>,
  after: number,
  upto: number,
): DueTaskReminder[] {
  const due: DueTaskReminder[] = [];
  for (const task of tasks) {
    const reminder = task.reminder;
    if (!reminder?.enabled || task.status === "done") continue;
    if (!isDueDate(task.dueDate) || !isReminderTime(reminder.time)) continue;
    const at = momentOf(task.dueDate, reminder.time);
    if (at > after && at <= upto) {
      due.push({ id: `${task.id}|${task.dueDate}|${reminder.time}`, task, at });
    }
  }
  return due.sort((left, right) => left.at - right.at);
}
