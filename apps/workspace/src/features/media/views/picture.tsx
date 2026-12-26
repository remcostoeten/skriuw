import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import { FileTile } from "@/features/media/file-tile";
import {
  isAudioMime,
  isVideoMime,
  isVisualMime,
  mediaDisplayName,
  type MediaLibraryEntry,
} from "@/features/media/media-library-model";
import { PlayIcon } from "@/shared/icons/static";
import {
  resolvedImageBlobUrl,
  resolveImageBlobUrl,
  resolveMediaPlaybackUrl,
} from "@/platform/runtime/media-urls";
import { cn } from "@skriuw/shared/helpers/cn";
import { useNearViewport } from "@/shared/viewport/use-near-viewport";

type MediaUrl = {
  url: string | null;
  onVideoError: () => void;
};

export function useMediaUrl(entry: MediaLibraryEntry, enabled: boolean): MediaUrl {
  const { contentHash, mimeType, missingBlob } = entry;
  const video = isVideoMime(mimeType);
  const playable = video || isAudioMime(mimeType);
  const resolvable = playable || isVisualMime(mimeType);
  const [url, setUrl] = useState(() => (playable ? null : resolvedImageBlobUrl(contentHash)));
  const [useBlob, setUseBlob] = useState(false);

  useEffect(() => {
    if (missingBlob || !enabled || !resolvable) return;
    let active = true;
    const resolve = playable && !useBlob ? resolveMediaPlaybackUrl : resolveImageBlobUrl;
    resolve(contentHash, mimeType).then(
      (resolved) => {
        if (active) setUrl(resolved);
      },
      (error) => {
        console.error("media preview failed", error);
        if (active) setUrl(null);
      },
    );
    return () => {
      active = false;
    };
  }, [contentHash, enabled, mimeType, missingBlob, useBlob, playable, resolvable]);

  return { url, onVideoError: () => setUseBlob(true) };
}

type Props = {
  entry: MediaLibraryEntry;
  className?: string;
  onMeasure?: (ratio: number) => void;
};

export function Picture({ entry, className, onMeasure }: Props) {
  const t = useT();
  const [ref, near] = useNearViewport<HTMLSpanElement>("400px");
  const { url, onVideoError } = useMediaUrl(entry, near);
  const name = entry.alt || mediaDisplayName(entry);

  function measure(width: number, height: number): void {
    if (width > 0 && height > 0) onMeasure?.(width / height);
  }

  return (
    <span
      ref={ref}
      className={cn(
        "relative grid place-items-center overflow-hidden text-center text-[12px] text-muted-foreground",
        (entry.missingBlob || url === null) && "bg-theme-hover",
        className,
      )}
    >
      {entry.missingBlob ? (
        t("media.fileMissing")
      ) : !isVisualMime(entry.mimeType) ? (
        <FileTile mimeType={entry.mimeType} name={name} className="absolute inset-0" />
      ) : near && url !== null ? (
        isVideoMime(entry.mimeType) ? (
          <>
            <video
              src={url}
              className="absolute inset-0 block h-full w-full object-cover"
              preload="auto"
              muted
              playsInline
              aria-label={name}
              onLoadedData={(event) => {
                const video = event.currentTarget;
                measure(video.videoWidth, video.videoHeight);
                // WebKitGTK paints no poster for a paused video until a frame is decoded.
                video.currentTime = 0.001;
              }}
              onError={onVideoError}
            />
            <PlayIcon
              size={16}
              className="pointer-events-none absolute right-2 bottom-2 text-white"
            />
          </>
        ) : (
          <img
            src={url}
            alt={name}
            className="absolute inset-0 block h-full w-full object-cover"
            draggable={false}
            onLoad={(event) =>
              measure(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
            }
          />
        )
      ) : null}
    </span>
  );
}
