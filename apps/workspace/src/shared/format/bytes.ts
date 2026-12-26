import { perLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

const decimalFormatter = perLocale(
  (locale) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      useGrouping: false,
    }),
  "en",
);

function oneDecimal(value: number): string {
  return decimalFormatter().format(Number(value.toFixed(1)));
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return t("shared.sizeBytes", { value: bytes });
  }
  if (bytes < 1024 * 1024) {
    return `${oneDecimal(bytes / 1024)} KB`;
  }
  return `${oneDecimal(bytes / (1024 * 1024))} MB`;
}

export function formatSizeBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${oneDecimal(bytes / 1024)} KB`;
  }
  return `${oneDecimal(bytes / (1024 * 1024))} MB`;
}
