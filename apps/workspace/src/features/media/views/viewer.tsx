import { useT } from "@/shared/i18n/use-t";
import { useState, type ReactNode } from "react";
import { FileTile } from "@/features/media/file-tile";
import {
  isAudioMime,
  isVideoMime,
  isVisualMime,
  mediaDisplayName,
  type MediaLibraryEntry,
} from "@/features/media/media-library-model";
import { MediaLightboxVideo, ZoomableImage } from "@/features/media/media-lightbox";
import { saveAttachmentCopy } from "@/platform/runtime/media-urls";
import { AppIcon } from "@/shared/icons/app-icon";
import { cn } from "@skriuw/shared/helpers/cn";
import { Dialog, useDialogClose } from "@/shared/ui/dialog";
import { showToast } from "@/shared/ui/toast";
import { useMediaUrl } from "./picture";
import { quietButton } from "./styles";

type Props = {
  entries: readonly MediaLibraryEntry[];
  hash: string;
  onMove: (hash: string) => void;
  onClose: () => void;
  renderDetails?: (entry: MediaLibraryEntry) => ReactNode;
};

export function Viewer({ entries, hash, onMove, onClose, renderDetails }: Props) {
  const t = useT();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const index = entries.findIndex((entry) => entry.contentHash === hash);
  const entry = entries[index];
  if (!entry) return null;

  function step(offset: number): void {
    const next = entries[index + offset];
    if (next) onMove(next.contentHash);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
    else if (event.key.toLowerCase() === "i" && renderDetails) setDetailsOpen((open) => !open);
    else return;
    event.preventDefault();
  }

  return (
    <Dialog
      open
      title={mediaDisplayName(entry)}
      showHeader={false}
      className="media-preview-dialog dialog-fullscreen focus-fill h-(--viewport-height) max-h-none w-(--viewport-width) max-w-none rounded-none border-0 pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left)"
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        if (document.activeElement?.closest("[data-escape-local]")) event.preventDefault();
      }}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="relative flex h-full min-h-0 bg-theme-deep">
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-1 px-3">
            <BackButton />
            <span className="mr-2 ml-auto text-[12px] tabular-nums text-muted-foreground">
              {t("media.positionOf", { index: index + 1, total: entries.length })}
            </span>
            <button
              type="button"
              className={quietButton}
              aria-label={t("media.previousFile")}
              disabled={index === 0}
              onClick={() => step(-1)}
            >
              <AppIcon name="back" size={16} />
            </button>
            <button
              type="button"
              className={quietButton}
              aria-label={t("media.nextFile")}
              disabled={index === entries.length - 1}
              onClick={() => step(1)}
            >
              <AppIcon name="forward" size={16} />
            </button>
            {renderDetails && (
              <button
                type="button"
                aria-expanded={detailsOpen}
                className={cn(quietButton, detailsOpen && "bg-theme-hover text-foreground")}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                {t("media.detailsPanel")}
              </button>
            )}
          </header>
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-5">
            <ViewerMedia key={entry.contentHash} entry={entry} />
          </div>
        </div>
        {renderDetails && detailsOpen && (
          <aside
            aria-label={t("media.detailsPanel")}
            className="w-80 shrink-0 overflow-y-auto bg-theme-editor px-6 pt-4 pb-6 max-[899px]:absolute max-[899px]:inset-x-0 max-[899px]:top-14 max-[899px]:bottom-0 max-[899px]:z-10 max-[899px]:w-auto"
          >
            {renderDetails(entry)}
          </aside>
        )}
      </div>
    </Dialog>
  );
}

function ViewerMedia({ entry }: { entry: MediaLibraryEntry }) {
  const t = useT();
  const { url, onVideoError } = useMediaUrl(entry, true);
  if (entry.missingBlob) {
    return <p className="m-0 text-[13px] text-muted-foreground">{t("media.fileMissing")}</p>;
  }
  if (!isVisualMime(entry.mimeType)) {
    return <ViewerFile entry={entry} url={url} />;
  }
  if (url === null) return null;
  return isVideoMime(entry.mimeType) ? (
    <MediaLightboxVideo src={url} onError={onVideoError} />
  ) : (
    <ZoomableImage src={url} alt={entry.alt || mediaDisplayName(entry)} />
  );
}

function ViewerFile({ entry, url }: { entry: MediaLibraryEntry; url: string | null }) {
  const t = useT();
  const name = mediaDisplayName(entry);

  function save(): void {
    saveAttachmentCopy(entry.contentHash, entry.mimeType, name).catch((error) => {
      console.error("attachment save failed", error);
      showToast({ message: t("media.saveFileFailed") });
    });
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <FileTile mimeType={entry.mimeType} name={name} className="size-40 rounded-md" />
      {isAudioMime(entry.mimeType) && url !== null && (
        <audio controls src={url} aria-label={name}>
          <track kind="captions" />
        </audio>
      )}
      <button type="button" className={quietButton} onClick={save}>
        {t("media.saveCopy")}
      </button>
    </div>
  );
}

function BackButton() {
  const t = useT();
  const close = useDialogClose();
  return (
    <button type="button" className={quietButton} onClick={close}>
      <AppIcon name="back" size={16} />
      {t("settingsMedia.media")}
    </button>
  );
}
