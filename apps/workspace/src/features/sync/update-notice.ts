import type { SyncCapabilityView } from "@skriuw/renderer-core/contracts/workspace";
import { syncUpdateNotice } from "@skriuw/renderer-core/sync/update-notice";
import { formatLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";

/**
 * @name translatedSyncUpdateNotice
 * @description `syncUpdateNotice` in the active language.
 *
 * @example
 * const notice = translatedSyncUpdateNotice(capability);
 */
export function translatedSyncUpdateNotice(view: SyncCapabilityView | null): string | null {
  return syncUpdateNotice(view, {
    deferred: (count) =>
      t("sync.deferredChanges", { count, formatted: count.toLocaleString(formatLocale("en")) }),
    archiveIncomplete: () => t("sync.archiveIncomplete"),
  });
}
