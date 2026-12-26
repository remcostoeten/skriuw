import type { DueReminder } from "@skriuw/renderer-core/calendar/reminders";
import type { CalendarTitleWording } from "@skriuw/renderer-core/calendar/title";
import { formatLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

export function titleWording(): CalendarTitleWording {
  return {
    locale: formatLocale("en-GB") ?? "en-GB",
    week: (week) => t("calendar.weekNumber", { week }),
    agenda: t("calendar.agenda"),
    from: (date) => t("calendar.fromDate", { date }),
  };
}

/** The notification body of a reminder, as `reminderText` words it in English. */
export function reminderBody(reminder: DueReminder, clock: string): string {
  if (reminder.minutes <= 0) return t("calendar.reminderNow", { clock });
  if (reminder.minutes < 60) {
    return t("calendar.reminderMinutes", { minutes: reminder.minutes, clock });
  }
  return t("calendar.reminderHours", { count: Math.round(reminder.minutes / 60), clock });
}

/** Why `validateDraft` refused a draft, in the active language. */
export function draftProblemText(problem: string): string {
  switch (problem) {
    case "Choose a calendar.":
      return t("calendar.chooseCalendar");
    case "Choose a date.":
      return t("calendar.chooseDate");
    case "The end date is before the start date.":
      return t("calendar.endBeforeStartDate");
    case "Enter times as hours and minutes.":
      return t("calendar.enterTimes");
    case "The event ends before it starts.":
      return t("calendar.endsBeforeStart");
    default:
      return problem;
  }
}
