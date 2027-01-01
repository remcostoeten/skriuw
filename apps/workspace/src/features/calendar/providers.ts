import type { CalendarRecord } from "@skriuw/renderer-core/contracts/workspace";
import { t } from "@/shared/i18n/translate";

/** Where a calendar lives, as the calendar pickers and toasts name it. */
export const CALENDAR_PROVIDER_NAMES: Record<CalendarRecord["kind"], string> = {
  local: "Skriuw",
  google: "Google",
  outlook: "Outlook",
  caldav: "Apple",
  get ics() {
    return t("calendar.linkProvider");
  },
};
