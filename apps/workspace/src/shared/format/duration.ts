import { t } from "@/shared/i18n/translate";

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) {
    return t("shared.durationSeconds", { seconds });
  }
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) {
    return remainingSeconds > 0
      ? t("shared.durationMinutesSeconds", { minutes, seconds: remainingSeconds })
      : t("shared.durationMinutes", { minutes });
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0
    ? t("shared.durationHoursMinutes", { hours, minutes: remainingMinutes })
    : t("shared.durationHours", { hours });
}
