import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { listMediaBlobs } from "@/platform/runtime/commands";
import type { MediaBlobPayload } from "@/platform/ports/media";
import { COMPACT_EMPTY_STATE_STYLE, EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { IconStack } from "@/shared/empty-state/illustrations";
import { ImageIcon, SearchIcon, UploadIcon, VideoIcon } from "@/shared/icons/static";
import { resolveImageBlobUrl, resolveMediaPlaybackUrl } from "@/platform/runtime/media-urls";
import { Dialog } from "@/shared/ui/dialog";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import { useNearViewport } from "@/shared/viewport/use-near-viewport";
import { COARSE_POINTER_QUERY } from "@/shared/viewport/queries";
import type { MediaMetadata } from "@skriuw/renderer-core/contracts/workspace";
import { filterLibraryMedia } from "./library-search";
import { useT } from "@/shared/i18n/use-t";

const PAGE_SIZE = 48;

export type LibraryMediaKind = "image" | "video";

type Props = {
  open: boolean;
  kind: LibraryMediaKind;
  onOpenChange: (open: boolean) => void;
  onSelect: (blob: MediaBlobPayload) => void;
  onUpload: () => void;
  onUseUrl?: () => void;
  /** Names and alt text people gave assets, so search can match them. */
  metadata?: ReadonlyMap<string, MediaMetadata>;
};

export function MediaLibraryPicker({
  open,
  kind,
  onOpenChange,
  onSelect,
  onUpload,
  onUseUrl,
  metadata,
}: Props) {
  const t = useT();
  const coarse = useMediaQuery(COARSE_POINTER_QUERY);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [blobs, setBlobs] = useState<MediaBlobPayload[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const isImage = kind === "image";
  const Icon = kind === "image" ? ImageIcon : VideoIcon;

  useEffect(() => {
    if (!open) return;
    setBlobs(null);
    setFailed(false);
    setQuery("");
    setActiveIndex(0);
    setVisibleLimit(PAGE_SIZE);
    void listMediaBlobs()
      .then(setBlobs)
      .catch(() => {
        setBlobs([]);
        setFailed(true);
      });
  }, [open]);

  const items = useMemo(
    () => filterLibraryMedia(blobs ?? [], kind, query, metadata),
    [blobs, kind, metadata, query],
  );
  const shown = items.slice(0, visibleLimit);

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(items.length - 1, 0)));
  }, [items.length]);

  function moveFocus(next: number): void {
    const index = Math.max(0, Math.min(next, shown.length - 1));
    setActiveIndex(index);
    cardRefs.current[index]?.focus();
  }

  function handleCardKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(shown.length - 1);
    }
  }

  return (
    <Dialog
      open={open}
      title={isImage ? t("editor.chooseImage") : t("editor.chooseVideo")}
      className="w-[min(760px,calc(100vw-24px))]"
      onOpenChange={onOpenChange}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3.5 py-2.5">
        <p className="text-xs text-muted-foreground">
          {isImage ? t("editor.pickImage") : t("editor.pickVideo")}
          {coarse ? "" : ` ${t("editor.arrowKeysHint")}`}
        </p>
        <span className="flex shrink-0 items-center gap-2">
          {onUseUrl && (
            <button
              type="button"
              className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted pointer-coarse:min-h-11 pointer-coarse:px-3.5"
              onClick={onUseUrl}
            >
              {t("editor.embedUrlInstead")}
            </button>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted pointer-coarse:min-h-11 pointer-coarse:px-3.5"
            onClick={onUpload}
          >
            <UploadIcon size={13} /> {t("editor.uploadNew")}
          </button>
        </span>
      </div>
      <label className="relative m-3 block">
        <SearchIcon
          size={13}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <span className="sr-only">
          {isImage ? t("editor.searchImageAssets") : t("editor.searchVideoAssets")}
        </span>
        <input
          autoFocus={!coarse}
          type="search"
          value={query}
          placeholder={isImage ? t("editor.searchImageAssets") : t("editor.searchVideoAssets")}
          className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-xs outline-none [&::-webkit-search-cancel-button]:hidden placeholder:text-muted-foreground transition-colors focus-visible:border-foreground/45 pointer-coarse:h-11 pointer-coarse:text-base"
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      {failed ? (
        <p className="p-6 text-center text-sm text-destructive">{t("editor.mediaLoadFailed")}</p>
      ) : blobs === null ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          {isImage ? t("editor.loadingImageAssets") : t("editor.loadingVideoAssets")}
        </p>
      ) : items.length === 0 ? (
        <EmptyState
          colors={EMPTY_STATE_COLORS}
          style={COMPACT_EMPTY_STATE_STYLE}
          illustration={<IconStack icon={<Icon />} />}
          title={isImage ? t("editor.noImageMatch") : t("editor.noVideoMatch")}
          actions={[
            {
              id: "upload",
              label: isImage ? t("editor.uploadImage") : t("editor.uploadVideo"),
              onClick: onUpload,
            },
          ]}
        />
      ) : (
        <ul
          aria-label={isImage ? t("editor.imageAssets") : t("editor.videoAssets")}
          className="grid max-h-[52dvh] list-none grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5 overflow-y-auto p-3.5"
        >
          {shown.map((item, index) => (
            <li key={item.contentHash}>
              <button
                ref={(element) => {
                  cardRefs.current[index] = element;
                }}
                type="button"
                tabIndex={index === activeIndex ? 0 : -1}
                aria-label={t("editor.useAsset", {
                  type: item.mimeType,
                  hash: item.contentHash.slice(0, 12),
                  size: Math.ceil(item.byteSize / 1024),
                })}
                className="group/media block w-full overflow-hidden rounded-md border border-border bg-muted text-left outline-none transition-colors hover:border-foreground/30 focus-visible:border-foreground/60"
                onFocus={() => setActiveIndex(index)}
                onKeyDown={(event) => handleCardKeyDown(event, index)}
                onClick={() => onSelect(item)}
              >
                <AssetPreview blob={item} kind={kind} />
                <span className="flex items-center justify-between gap-2 px-2 py-1.5 font-mono text-[10px] text-muted-foreground">
                  <span className="truncate">
                    {item.mimeType.replace(`${kind}/`, "").toUpperCase()}
                  </span>
                  <span className="shrink-0">{Math.ceil(item.byteSize / 1024)} KB</span>
                </span>
              </button>
            </li>
          ))}
          {items.length > shown.length && (
            <li className="col-span-full flex justify-center">
              <button
                type="button"
                className="rounded-md pointer-coarse:min-h-11 min-h-8 border border-border px-3.5 text-xs font-medium hover:bg-muted"
                onClick={() => setVisibleLimit((limit) => limit + PAGE_SIZE)}
              >
                {t("editor.showMoreAssets", {
                  count: Math.min(PAGE_SIZE, items.length - shown.length),
                })}
              </button>
            </li>
          )}
        </ul>
      )}
    </Dialog>
  );
}

type AssetPreviewProps = { blob: MediaBlobPayload; kind: LibraryMediaKind };

function AssetPreview({ blob, kind }: AssetPreviewProps) {
  const [frameRef, near] = useNearViewport<HTMLSpanElement>("300px");
  return (
    <span ref={frameRef} className="relative block h-24 w-full bg-muted">
      {near && <AssetFrame blob={blob} kind={kind} />}
      {kind === "video" && (
        <VideoIcon
          size={16}
          className="pointer-events-none absolute left-1.5 top-1.5 text-white drop-shadow"
          aria-hidden="true"
        />
      )}
    </span>
  );
}

function AssetFrame({ blob, kind }: AssetPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const resolve =
      kind === "image"
        ? resolveImageBlobUrl(blob.contentHash, blob.mimeType)
        : resolveMediaPlaybackUrl(blob.contentHash, blob.mimeType);
    void resolve
      .then((value) => {
        if (active) setUrl(value);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
    };
  }, [blob.byteSize, blob.contentHash, blob.mimeType, kind]);
  if (!url) return null;
  if (kind === "video") {
    return (
      <video src={url} muted playsInline preload="none" className="h-24 w-full object-cover" />
    );
  }
  return <img src={url} alt="" loading="lazy" className="h-24 w-full object-cover" />;
}
