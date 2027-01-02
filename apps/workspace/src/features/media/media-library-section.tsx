import { countUnusedMedia } from "@/features/media/media-library-model";
import { useMediaLibrary } from "@/features/media/use-media-library";
import { countFiles } from "@/features/media/views/model";
import { formatSizeBytes } from "@/shared/format/bytes";
import { useT } from "@/shared/i18n/use-t";
import { FolderOpenIcon } from "@/shared/icons/static";
import { Button } from "@/shared/ui/button";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsRow,
  settingsRowDetail,
  settingsRowLabel,
  settingsSection,
} from "@/shared/ui/settings-controls";
import type { RendererStore } from "@skriuw/renderer-core/store/types";

type Props = {
  store: RendererStore;
  onOpenMedia: () => void;
};

export function MediaSection({ store, onOpenMedia }: Props) {
  const t = useT();
  const library = useMediaLibrary(store);
  const { entries, status } = library;
  const unusedCount = countUnusedMedia(entries);
  const totalSize = entries.reduce(
    (total, entry) => total + (entry.missingBlob ? 0 : entry.byteSize),
    0,
  );

  return (
    <section aria-label={t("settingsMedia.media")} className={settingsSection}>
      <SettingsGroup
        id="library"
        title={t("settingsMedia.storageTitle")}
        keywords={t("settingsMedia.libraryKeywords")}
      >
        <SettingsRow label={t("media.library")} detail={t("settingsMedia.browseOnMediaPage")}>
          <button type="button" className={settingsButton} onClick={onOpenMedia}>
            {t("settingsMedia.openMedia")}
          </button>
        </SettingsRow>
        <SettingsRow
          label={t("settingsMedia.storedFiles")}
          detail={t("settingsMedia.storedOncePerUniqueFile")}
          notes={
            status === "ready" ? (
              <span className={settingsRowDetail}>
                {countFiles(entries.length)}, {formatSizeBytes(totalSize)}
                {unusedCount > 0 ? `, ${t("media.unusedCount", { count: unusedCount })}` : ""}
              </span>
            ) : null
          }
        >
          <button type="button" className={settingsButton} onClick={library.revealFolder}>
            <FolderOpenIcon size={15} />
            {t("settingsMedia.showInFileManager")}
          </button>
        </SettingsRow>
        {status === "failed" && (
          <div className={`${settingsRow} text-destructive`} role="alert">
            <span className={settingsRowLabel}>{t("settingsMedia.theMediaLibraryCouldNotBe")}</span>
            <button type="button" className={settingsButton} onClick={library.retry}>
              {t("settingsMedia.retry")}
            </button>
          </div>
        )}
        {unusedCount > 0 && (
          <SettingsRow
            label={t("settingsMedia.removeAllUnused")}
            detail={t("settingsMedia.deletesEveryImageThatNoNote")}
          >
            <InlineConfirm
              confirmLabel={t("settingsMedia.deleteUnused", { count: unusedCount })}
              onConfirm={library.sweep}
              renderIdle={(arm) => (
                <Button variant="danger" onClick={arm}>
                  {t("settingsMedia.removeAllUnused")}
                </Button>
              )}
            />
          </SettingsRow>
        )}
      </SettingsGroup>
    </section>
  );
}
