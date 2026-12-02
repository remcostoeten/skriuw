import type { EventOccurrence } from "../contracts/workspace";

export type DueReminder = {
  id: string;
  occurrence: EventOccurrence;
  minutes: number;
  at: number;
};

/**
 * @name dueReminders
 * @description The reminders whose moment falls after `after` and at or
 * before `upto`, earliest first. Cancelled events remind nobody.
 * @example dueReminders(occurrences, lastCheck, Date.now())
 */
export function dueReminders(
  occurrences: readonly EventOccurrence[],
  after: number,
  upto: number,
): DueReminder[] {
  const due: DueReminder[] = [];
  for (const occurrence of occurrences) {
    if (occurrence.status === "cancelled") continue;
    for (const minutes of new Set(occurrence.reminders)) {
      const at = occurrence.startUtc - minutes * 60_000;
      if (at > after && at <= upto) {
        due.push({
          id: `${occurrence.key}|${occurrence.startUtc}|${minutes}`,
          occurrence,
          minutes,
          at,
        });
      }
    }
  }
  return due.sort((left, right) => left.at - right.at);
}

/**
 * @name reminderText
 * @description The notification body of a reminder.
 * @example reminderText(reminder, "09:00")
 */
export function reminderText(reminder: DueReminder, clock: string): string {
  if (reminder.minutes <= 0) return `Now, ${clock}`;
  if (reminder.minutes < 60) return `In ${reminder.minutes} minutes, ${clock}`;
  const hours = Math.round(reminder.minutes / 60);
  return hours === 1 ? `In 1 hour, ${clock}` : `In ${hours} hours, ${clock}`;
}
