import { formatListDate, formatLongDate, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { formatLocale } from "@/shared/i18n/format";

export function longDate(key: DateKey): string {
  return formatLongDate(key, formatLocale("en"));
}

export function listDate(key: DateKey): string {
  return formatListDate(key, formatLocale("en"));
}
