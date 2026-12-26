import { clamp } from "@skriuw/shared/helpers/clamp";
import { useEffect, useMemo, useRef, useState } from "react";
import { commitOperations } from "@/store/commit";
import { downloadRemoteMedia, listMediaBlobs, storeNoteImage } from "@/platform/runtime/commands";
import type { MediaBlobPayload } from "@/platform/ports/media";
import type { StoredImagePayload } from "@skriuw/renderer-core/bridge/port";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { pickImageFiles } from "@/features/editor/media";
import { registerPendingWork } from "@/store/pending-work";
import {
  CloseIcon,
  DownloadIcon,
  ImageIcon,
  MaximizeIcon,
  RestoreIcon,
  SearchIcon,
} from "@/shared/icons/static";
import { noop } from "@skriuw/shared/helpers/noop";
import { COMPACT_EMPTY_STATE_STYLE, EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { SearchIllustration, UploadIllustration } from "@/shared/empty-state/illustrations";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { Dialog } from "@/shared/ui/dialog";
import { Select } from "@/shared/ui/select";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { resolveImageBlobUrl, resolvedImageBlobUrl } from "@/platform/runtime/media-urls";
import {
  projectCoverMediaPicker,
  type CoverMediaPickerFilter,
  type CoverMediaPickerSort,
} from "@/features/media/cover-media-picker-model";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import {
  applyCoverFocalPreset,
  COVER_FOCAL_PRESETS,
  coverTransformForKey,
  type CoverTransform,
} from "./cover/transform-model";
import { COVER_GRADIENTS, coverGradientCss } from "./cover/gradient-model";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

type Props = {
  store: RendererStore;
  selectNoteId: (state: RendererState) => string | null;
};

type ImageDimensions = {
  width: number;
  height: number;
};

type DragOrigin = CoverTransform & {
  pointerId: number;
  clientX: number;
  clientY: number;
};

const inFlightCoverWrites = new Set<Promise<void>>();

registerPendingWork(() => Promise.all(inFlightCoverWrites).then(() => undefined));

function selectMediaMetadata(state: RendererState) {
  return state.mediaMetadata;
}

function selectImages(state: RendererState) {
  return state.images;
}

async function imageDimensions(file: File): Promise<ImageDimensions | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dimensions;
  } catch {
    return null;
  }
}

/**
 * Reads the intrinsic size of an already-stored blob. Downloads arrive as raw
 * bytes rather than a `File`, so the dimensions come from the blob URL the
 * cover would render anyway.
 */
function storedImageDimensions(url: string | null): Promise<ImageDimensions | null> {
  if (url === null) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const probe = new Image();
    probe.onload = () => resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
    probe.onerror = () => resolve(null);
    probe.src = url;
  });
}

function failureMessage(reason: unknown): string {
  if (typeof reason === "string" && reason.length > 0) {
    return reason;
  }
  if (reason instanceof Error && reason.message.length > 0) {
    return reason.message;
  }
  return t("noteChrome.coverAddFailed");
}

function useCoverUrl(contentHash: string | null, mimeType: string | null): string | null {
  const [resolved, setResolved] = useState<{ contentHash: string; url: string } | null>(null);
  useEffect(() => {
    if (contentHash === null || mimeType === null || resolvedImageBlobUrl(contentHash) !== null) {
      return;
    }
    let active = true;
    void resolveImageBlobUrl(contentHash, mimeType).then((url) => {
      if (active) setResolved({ contentHash, url });
    });
    return () => {
      active = false;
    };
  }, [contentHash, mimeType]);
  if (contentHash === null || mimeType === null) {
    return null;
  }
  const cached = resolvedImageBlobUrl(contentHash);
  if (cached !== null) {
    return cached;
  }
  return resolved?.contentHash === contentHash ? resolved.url : null;
}

export function NoteCover({ store, selectNoteId }: Props) {
  const t = useT();
  const noteId = useRendererSelector(store, selectNoteId);
  const selectCoverImageId = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverImageId ?? null) : null;
    },
    [selectNoteId],
  );
  const coverImageId = useRendererSelector(store, selectCoverImageId);
  const selectCoverGradient = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverGradient ?? null) : null;
    },
    [selectNoteId],
  );
  const coverGradient = useRendererSelector(store, selectCoverGradient);
  const gradientCss = coverGradientCss(coverGradient);
  const selectFullWidth = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverFullWidth ?? false) : false;
    },
    [selectNoteId],
  );
  const fullWidth = useRendererSelector(store, selectFullWidth);
  const selectPositionX = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverPositionX ?? 50) : 50;
    },
    [selectNoteId],
  );
  const selectPositionY = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverPositionY ?? 50) : 50;
    },
    [selectNoteId],
  );
  const selectZoom = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected ? (state.sourceNodes.get(selected)?.coverZoom ?? 1) : 1;
    },
    [selectNoteId],
  );
  const positionX = useRendererSelector(store, selectPositionX);
  const positionY = useRendererSelector(store, selectPositionY);
  const zoom = useRendererSelector(store, selectZoom);
  const selectCoverImage = useMemo(
    () => (state: RendererState) => (coverImageId ? state.images.get(coverImageId) : undefined),
    [coverImageId],
  );
  const image = useRendererSelector(store, selectCoverImage);
  const images = useRendererSelector(store, selectImages);
  const mediaMetadata = useRendererSelector(store, selectMediaMetadata);
  const url = useCoverUrl(image?.contentHash ?? null, image?.mimeType ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [canZoom, setCanZoom] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerBlobs, setPickerBlobs] = useState<MediaBlobPayload[] | null>(null);
  const [pickerFailed, setPickerFailed] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<CoverTransform>({ positionX, positionY, zoom });
  const dragRef = useRef<DragOrigin | null>(null);

  useEffect(() => {
    if (!editing) {
      draftRef.current = { positionX, positionY, zoom };
    }
  }, [editing, positionX, positionY, zoom]);

  useEffect(() => {
    if (editing) {
      coverRef.current?.focus();
    }
  }, [editing]);

  function paintTransform(transform: CoverTransform): void {
    const element = imageRef.current;
    if (!element) return;
    element.style.objectPosition = `${transform.positionX}% ${transform.positionY}%`;
    element.style.transform = `scale(${transform.zoom})`;
  }

  function commitTransform(transform: CoverTransform): void {
    if (noteId === null) return;
    draftRef.current = transform;
    paintTransform(transform);
    const write = commitOperations(store, [
      {
        type: "set_note_cover_transform",
        noteId,
        positionX: transform.positionX,
        positionY: transform.positionY,
        zoom: transform.zoom,
        at: Date.now(),
      },
    ])
      .catch((reason) => {
        console.error("cover transform update rejected", reason);
        setError(t("noteChrome.coverPositionFailed"));
      })
      .finally(() => inFlightCoverWrites.delete(write));
    inFlightCoverWrites.add(write);
  }

  function beginEditing(): void {
    draftRef.current = { positionX, positionY, zoom };
    setEditing(true);
    requestAnimationFrame(() => {
      paintTransform(draftRef.current);
      coverRef.current?.focus();
    });
  }

  function finishEditing(): void {
    setEditing(false);
    commitTransform(draftRef.current);
  }

  function resetTransform(): void {
    const reset = { positionX: 50, positionY: 50, zoom: 1 };
    draftRef.current = reset;
    paintTransform(reset);
    if (!editing) commitTransform(reset);
  }

  function setFocalPoint(
    presetId: (typeof COVER_FOCAL_PRESETS)[number]["id"],
    persist: boolean,
  ): void {
    const next = applyCoverFocalPreset(draftRef.current, presetId);
    draftRef.current = next;
    paintTransform(next);
    if (persist) commitTransform(next);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (!editing || event.target !== event.currentTarget) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setEditing(false);
      const saved = { positionX, positionY, zoom };
      draftRef.current = saved;
      paintTransform(saved);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      finishEditing();
      return;
    }
    const next = coverTransformForKey(draftRef.current, event.key, {
      shiftKey: event.shiftKey,
      maxZoom: canZoom ? 3 : 1,
    });
    if (next === null) return;
    event.preventDefault();
    draftRef.current = next;
    paintTransform(next);
  }

  function changeZoom(delta: number, persist: boolean): void {
    if (!canZoom && delta > 0) return;
    const current = draftRef.current;
    const next = { ...current, zoom: clamp(current.zoom + delta, 1, 3) };
    draftRef.current = next;
    paintTransform(next);
    if (persist) commitTransform(next);
  }

  function openMediaPicker(): void {
    setPickerOpen(true);
    setPickerFailed(false);
    void listMediaBlobs()
      .then((blobs) => setPickerBlobs(blobs))
      .catch(() => {
        setPickerBlobs([]);
        setPickerFailed(true);
      });
  }

  function uploadCover(): void {
    if (noteId === null || busy) return;
    setPickerOpen(false);
    pickImageFiles((files) => {
      const file = files[0];
      if (!file) return;
      setBusy(true);
      setError(null);
      const write = (async () => {
        const id = crypto.randomUUID();
        const [bytes, dimensions] = await Promise.all([
          file.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
          imageDimensions(file),
        ]);
        const stored = await storeNoteImage(bytes);
        const at = Date.now();
        await commitOperations(store, [
          {
            type: "attach_image",
            image: {
              id,
              noteId,
              contentHash: stored.contentHash,
              mimeType: stored.mimeType,
              byteSize: stored.byteSize,
              width: dimensions?.width ?? null,
              height: dimensions?.height ?? null,
              createdAt: at,
            },
          },
          { type: "set_note_cover", noteId, imageId: id, at },
        ]);
        draftRef.current = { positionX: 50, positionY: 50, zoom: 1 };
        setEditing(true);
      })()
        .catch((reason) => {
          console.error("cover image update rejected", reason);
          setError(t("noteChrome.coverSaveFailed"));
        })
        .finally(() => {
          inFlightCoverWrites.delete(write);
          setBusy(false);
        });
      inFlightCoverWrites.add(write);
    });
  }

  /**
   * Reuses this note's existing attachment for the same content hash so
   * picking a cover twice never registers a duplicate image record.
   */
  function coverOperations(
    targetNoteId: string,
    blob: { contentHash: string; mimeType: string; byteSize: number },
    dimensions: ImageDimensions | null,
  ) {
    const state = store.getState();
    const sameNote = [...state.images.values()].find(
      (candidate) =>
        candidate.noteId === targetNoteId && candidate.contentHash === blob.contentHash,
    );
    const known =
      sameNote ??
      [...state.images.values()].find((candidate) => candidate.contentHash === blob.contentHash);
    const imageId = sameNote?.id ?? crypto.randomUUID();
    const at = Date.now();
    return sameNote
      ? [{ type: "set_note_cover" as const, noteId: targetNoteId, imageId, at }]
      : [
          {
            type: "attach_image" as const,
            image: {
              id: imageId,
              noteId: targetNoteId,
              contentHash: blob.contentHash,
              mimeType: blob.mimeType,
              byteSize: blob.byteSize,
              width: dimensions?.width ?? known?.width ?? null,
              height: dimensions?.height ?? known?.height ?? null,
              createdAt: at,
            },
          },
          { type: "set_note_cover" as const, noteId: targetNoteId, imageId, at },
        ];
  }

  function selectMediaCover(blob: MediaBlobPayload): void {
    if (noteId === null || busy) return;
    setPickerOpen(false);
    setBusy(true);
    setError(null);
    const write = commitOperations(store, coverOperations(noteId, blob, null))
      .then(() => {
        draftRef.current = { positionX: 50, positionY: 50, zoom: 1 };
        setEditing(true);
      })
      .catch((reason) => {
        console.error("media cover selection rejected", reason);
        setError(t("noteChrome.coverAssetFailed"));
      })
      .finally(() => {
        inFlightCoverWrites.delete(write);
        setBusy(false);
      });
    inFlightCoverWrites.add(write);
  }

  /**
   * Downloads a pasted address into the blob store and adopts it as the cover.
   * The returned promise rejects with the reason so the picker can show it
   * without closing; the tracked copy only exists to hold shutdown open.
   */
  function addCoverFromUrl(url: string): Promise<void> {
    if (noteId === null || busy) return Promise.resolve();
    setBusy(true);
    setError(null);
    const download = (async () => {
      const stored: StoredImagePayload = await downloadRemoteMedia(url);
      const dimensions = await storedImageDimensions(
        await resolveImageBlobUrl(stored.contentHash, stored.mimeType),
      );
      await commitOperations(store, coverOperations(noteId, stored, dimensions));
      draftRef.current = { positionX: 50, positionY: 50, zoom: 1 };
      setPickerOpen(false);
      setEditing(true);
    })();
    const write = download.catch(noop).finally(() => {
      inFlightCoverWrites.delete(write);
      setBusy(false);
    });
    inFlightCoverWrites.add(write);
    return download;
  }

  function selectGradientCover(gradient: string): void {
    if (noteId === null || busy) return;
    setPickerOpen(false);
    setError(null);
    const write = commitOperations(store, [
      { type: "set_note_cover_gradient", noteId, gradient, at: Date.now() },
    ])
      .catch((reason) => {
        console.error("gradient cover selection rejected", reason);
        setError(t("noteChrome.coverGradientFailed"));
      })
      .finally(() => inFlightCoverWrites.delete(write));
    inFlightCoverWrites.add(write);
  }

  function removeCover(): void {
    if (noteId === null || busy) return;
    setError(null);
    const write = commitOperations(store, [
      coverGradient !== null
        ? { type: "set_note_cover_gradient" as const, noteId, gradient: null, at: Date.now() }
        : { type: "set_note_cover" as const, noteId, imageId: null, at: Date.now() },
    ])
      .catch((reason) => {
        console.error("cover image removal rejected", reason);
        setError(t("noteChrome.coverRemoveFailed"));
      })
      .finally(() => inFlightCoverWrites.delete(write));
    inFlightCoverWrites.add(write);
  }

  function toggleFullWidth(): void {
    if (noteId === null || busy) return;
    const write = commitOperations(store, [
      {
        type: "set_note_cover_full_width",
        noteId,
        fullWidth: !fullWidth,
        at: Date.now(),
      },
    ])
      .catch((reason) => {
        console.error("cover width update rejected", reason);
        setError(t("noteChrome.coverWidthFailed"));
      })
      .finally(() => inFlightCoverWrites.delete(write));
    inFlightCoverWrites.add(write);
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    if (!editing) {
      draftRef.current = { positionX, positionY, zoom };
      setEditing(true);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      ...draftRef.current,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    const origin = dragRef.current;
    if (!editing || origin?.pointerId !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const next = {
      positionX: clamp(
        origin.positionX - ((event.clientX - origin.clientX) / bounds.width) * 100,
        0,
        100,
      ),
      positionY: clamp(
        origin.positionY - ((event.clientY - origin.clientY) / bounds.height) * 100,
        0,
        100,
      ),
      zoom: origin.zoom,
    };
    draftRef.current = next;
    paintTransform(next);
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>): void {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>): void {
    if (!editing || (!canZoom && event.deltaY < 0)) return;
    event.preventDefault();
    changeZoom(event.deltaY < 0 ? 0.1 : -0.1, false);
  }

  const mediaPicker = (
    <CoverMediaPicker
      open={pickerOpen}
      blobs={pickerBlobs}
      images={images}
      mediaMetadata={mediaMetadata}
      currentCoverImageId={coverImageId}
      currentGradient={coverGradient}
      failed={pickerFailed}
      onOpenChange={setPickerOpen}
      onSelect={selectMediaCover}
      onSelectGradient={selectGradientCover}
      onUpload={uploadCover}
      onSubmitUrl={isBrowserRuntime() ? null : addCoverFromUrl}
    />
  );

  if (coverImageId === null && gradientCss !== null) {
    return (
      <>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                "group relative mb-5 h-52 overflow-hidden border border-border/40",
                fullWidth
                  ? "w-full rounded-none border-x-0"
                  : "mx-auto mt-8 w-[calc(100%_-_6rem)] max-w-[72ch] rounded-md",
              )}
              style={{ backgroundImage: gradientCss }}
            >
              <div className="absolute bottom-2.5 right-2.5 flex items-center rounded-md border border-border/50 bg-background/90 p-0.5 opacity-0 shadow-sm transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  disabled={busy}
                  onClick={openMediaPicker}
                >
                  <ImageIcon size={12} />
                  {t("noteChrome.change")}
                </button>
                <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={fullWidth}
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  disabled={busy}
                  onClick={toggleFullWidth}
                >
                  {fullWidth ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
                  {fullWidth ? t("noteChrome.contentWidth") : t("noteChrome.fullWidth")}
                </button>
                <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                <Tooltip label={t("noteChrome.removeCover")}>
                  <button
                    type="button"
                    aria-label={t("noteChrome.removeCover")}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                    disabled={busy}
                    onClick={removeCover}
                  >
                    <CloseIcon size={12} />
                  </button>
                </Tooltip>
              </div>
              {error && (
                <div className="absolute bottom-3 left-3 rounded bg-background/90 px-2 py-1 text-xs text-destructive">
                  {error}
                </div>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52">
            <ContextMenuItem onClick={toggleFullWidth}>
              {fullWidth ? t("noteChrome.useContentWidth") : t("noteChrome.useFullWidth")}
            </ContextMenuItem>
            <ContextMenuItem onClick={openMediaPicker}>
              {t("noteChrome.chooseAnotherCover")}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              className="text-destructive focus:text-destructive"
              onClick={removeCover}
            >
              {t("noteChrome.removeCover")}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        {mediaPicker}
      </>
    );
  }

  if (coverImageId === null) {
    return (
      <>
        <div className="absolute left-0 right-0 top-8 z-10 mx-auto h-0 w-[calc(100%_-_6rem)] max-w-[72ch]">
          <button
            type="button"
            className="absolute right-0 top-0 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/55 outline-none transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
            disabled={busy}
            onClick={openMediaPicker}
          >
            <ImageIcon size={12} />
            {busy ? t("noteChrome.addingCover") : t("noteChrome.addCover")}
          </button>
          {error && (
            <span className="absolute right-0 top-6 whitespace-nowrap text-xs text-destructive">
              {error}
            </span>
          )}
        </div>
        {mediaPicker}
      </>
    );
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={coverRef}
            tabIndex={editing ? 0 : -1}
            aria-label={editing ? t("noteChrome.adjustCoverImage") : undefined}
            className={cn(
              "group relative mb-5 h-52 overflow-hidden border border-border/40 bg-muted",
              editing && "cursor-grab select-none touch-none active:cursor-grabbing",
              fullWidth
                ? "w-full rounded-none border-x-0"
                : "mx-auto mt-8 w-[calc(100%_-_6rem)] max-w-[72ch] rounded-md",
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
            onWheel={handleWheel}
            onKeyDown={handleKeyDown}
          >
            {url ? (
              <img
                ref={imageRef}
                src={url}
                alt=""
                className={cn(
                  "pointer-events-none h-full w-full object-cover",
                  editing && "will-change-transform",
                )}
                style={{
                  objectPosition: `${positionX}% ${positionY}%`,
                  transform: `scale(${zoom})`,
                }}
                draggable={false}
                onLoad={(event) => {
                  const element = event.currentTarget;
                  setCanZoom(
                    element.naturalWidth > element.clientWidth ||
                      element.naturalHeight > element.clientHeight,
                  );
                  if (editing) paintTransform(draftRef.current);
                }}
              />
            ) : (
              <div
                className="h-full w-full animate-pulse bg-muted"
                aria-label={t("noteChrome.loadingCover")}
              />
            )}
            {editing ? (
              <>
                <div className="pointer-events-none absolute inset-x-0 top-3 text-center">
                  <span className="rounded bg-background/90 px-2 py-1 text-[11px] text-muted-foreground shadow-sm">
                    {t("noteChrome.adjustHint")}
                  </span>
                </div>
                <div
                  className="absolute bottom-2.5 left-1/2 flex -translate-x-1/2 items-center rounded-md border border-border/50 bg-background/95 p-0.5 shadow-sm"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <span
                    className="grid grid-cols-3 gap-0.5 px-1"
                    aria-label={t("noteChrome.focalPresets")}
                  >
                    {COVER_FOCAL_PRESETS.map((preset) => (
                      <Tooltip key={preset.id} label={preset.label}>
                        <button
                          type="button"
                          aria-label={preset.label}
                          className="h-2.5 w-2.5 rounded-[2px] border border-foreground/25 bg-muted hover:border-foreground hover:bg-foreground/25"
                          onClick={(event) => {
                            event.stopPropagation();
                            setFocalPoint(preset.id, false);
                          }}
                        />
                      </Tooltip>
                    ))}
                  </span>
                  <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                  <button
                    type="button"
                    aria-label={t("noteChrome.zoomOut")}
                    className="h-7 w-7 rounded text-sm text-foreground hover:bg-muted disabled:opacity-40"
                    onClick={(event) => {
                      event.stopPropagation();
                      changeZoom(-0.1, false);
                    }}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label={t("noteChrome.zoomIn")}
                    className="h-7 w-7 rounded text-sm text-foreground hover:bg-muted disabled:opacity-40"
                    disabled={!canZoom}
                    onClick={(event) => {
                      event.stopPropagation();
                      changeZoom(0.1, false);
                    }}
                  >
                    +
                  </button>
                  <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                  <button
                    type="button"
                    className="rounded px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={(event) => {
                      event.stopPropagation();
                      resetTransform();
                    }}
                  >
                    {t("noteChrome.reset")}
                  </button>
                  <button
                    type="button"
                    className="rounded bg-foreground px-2.5 py-1.5 text-[11px] font-medium text-background"
                    onClick={(event) => {
                      event.stopPropagation();
                      finishEditing();
                    }}
                  >
                    {t("noteChrome.done")}
                  </button>
                </div>
              </>
            ) : (
              <div
                className="absolute bottom-2.5 right-2.5 flex items-center rounded-md border border-border/50 bg-background/90 p-0.5 opacity-0 shadow-sm transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  disabled={busy}
                  onClick={openMediaPicker}
                >
                  <ImageIcon size={12} />
                  {busy ? t("noteChrome.saving") : t("noteChrome.change")}
                </button>
                <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={fullWidth}
                  className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  disabled={busy}
                  onClick={toggleFullWidth}
                >
                  {fullWidth ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
                  {fullWidth ? t("noteChrome.contentWidth") : t("noteChrome.fullWidth")}
                </button>
                <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
                <Tooltip label={t("noteChrome.removeCover")}>
                  <button
                    type="button"
                    aria-label={t("noteChrome.removeCover")}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                    disabled={busy}
                    onClick={removeCover}
                  >
                    <CloseIcon size={12} />
                  </button>
                </Tooltip>
              </div>
            )}
            {error && (
              <div className="absolute bottom-3 left-3 rounded bg-background/90 px-2 py-1 text-xs text-destructive">
                {error}
              </div>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem onClick={beginEditing}>{t("noteChrome.adjustCover")}</ContextMenuItem>
          <ContextMenuItem disabled={!canZoom || zoom >= 3} onClick={() => changeZoom(0.1, true)}>
            {t("noteChrome.zoomIn")}
          </ContextMenuItem>
          <ContextMenuItem disabled={zoom <= 1} onClick={() => changeZoom(-0.1, true)}>
            {t("noteChrome.zoomOut")}
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("noteChrome.focalPoint")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-40">
              {COVER_FOCAL_PRESETS.map((preset) => (
                <ContextMenuItem key={preset.id} onClick={() => setFocalPoint(preset.id, true)}>
                  {preset.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem onClick={resetTransform}>
            {t("noteChrome.resetPosition")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={toggleFullWidth}>
            {fullWidth ? t("noteChrome.useContentWidth") : t("noteChrome.useFullWidth")}
          </ContextMenuItem>
          <ContextMenuItem onClick={openMediaPicker}>
            {t("noteChrome.chooseFromMedia")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            className="text-destructive focus:text-destructive"
            onClick={removeCover}
          >
            {t("noteChrome.removeCover")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {mediaPicker}
    </>
  );
}

type CoverMediaPickerProps = {
  open: boolean;
  blobs: MediaBlobPayload[] | null;
  images: RendererState["images"];
  mediaMetadata: RendererState["mediaMetadata"];
  currentCoverImageId: string | null;
  currentGradient: string | null;
  failed: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (blob: MediaBlobPayload) => void;
  onSelectGradient: (gradient: string) => void;
  onUpload: () => void;
  onSubmitUrl: ((url: string) => Promise<void>) | null;
};

function CoverMediaPicker({
  open,
  blobs,
  images,
  mediaMetadata,
  currentCoverImageId,
  currentGradient,
  failed,
  onOpenChange,
  onSelect,
  onSelectGradient,
  onUpload,
  onSubmitUrl,
}: CoverMediaPickerProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CoverMediaPickerFilter>("all");
  const [sort, setSort] = useState<CoverMediaPickerSort>("recent");
  const items = useMemo(
    () =>
      projectCoverMediaPicker(blobs ?? [], images, {
        query,
        filter,
        sort,
        currentCoverImageId,
        metadata: mediaMetadata,
      }),
    [blobs, currentCoverImageId, filter, images, mediaMetadata, query, sort],
  );

  function submitRemoteUrl(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = remoteUrl.trim();
    if (!onSubmitUrl || trimmed.length === 0 || remoteBusy) return;
    setRemoteBusy(true);
    setRemoteError(null);
    void onSubmitUrl(trimmed)
      .then(() => setRemoteUrl(""))
      .catch((reason) => setRemoteError(failureMessage(reason)))
      .finally(() => setRemoteBusy(false));
  }

  return (
    <Dialog
      open={open}
      title={t("noteChrome.chooseCover")}
      className="w-[min(760px,calc(100vw-24px))]"
      onOpenChange={onOpenChange}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3.5 py-2.5">
        <p className="text-xs text-muted-foreground">{t("noteChrome.pickStoredImage")}</p>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          onClick={onUpload}
        >
          <ImageIcon size={13} />
          {t("noteChrome.uploadNew")}
        </button>
      </div>
      <div className="border-b border-border px-3.5 py-2.5">
        <p className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">
          {t("noteChrome.gradients")}
        </p>
        <ul
          className="flex list-none flex-wrap gap-1.5 p-0"
          aria-label={t("noteChrome.coverGradients")}
        >
          {COVER_GRADIENTS.map((gradient) => (
            <li key={gradient.id}>
              <button
                type="button"
                aria-label={gradient.label}
                aria-pressed={currentGradient === gradient.id}
                title={gradient.label}
                className={cn(
                  "h-8 w-14 rounded border outline-none transition-colors hover:border-foreground/40 focus-visible:border-foreground",
                  currentGradient === gradient.id ? "border-foreground/60" : "border-border",
                )}
                style={{ backgroundImage: gradient.css }}
                onClick={() => onSelectGradient(gradient.id)}
              />
            </li>
          ))}
        </ul>
      </div>
      {onSubmitUrl && (
        <form
          className="flex flex-wrap items-center gap-2 border-b border-border px-3.5 py-2.5"
          onSubmit={submitRemoteUrl}
        >
          <label className="min-w-48 flex-1">
            <span className="sr-only">{t("noteChrome.imageAddress")}</span>
            <input
              type="url"
              inputMode="url"
              value={remoteUrl}
              placeholder={t("noteChrome.imageAddressPlaceholder")}
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none placeholder:text-muted-foreground transition-colors focus-visible:border-foreground/45"
              onChange={(event) => {
                setRemoteUrl(event.currentTarget.value);
                setRemoteError(null);
              }}
            />
          </label>
          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            disabled={remoteBusy || remoteUrl.trim().length === 0}
          >
            <DownloadIcon size={13} />
            {remoteBusy ? t("noteChrome.downloading") : t("noteChrome.download")}
          </button>
          <p className="w-full text-[11px] text-muted-foreground">
            {remoteError ? (
              <span className="text-destructive">{remoteError}</span>
            ) : (
              t("noteChrome.downloadOnce")
            )}
          </p>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3.5 py-2.5">
        <label className="relative min-w-48 flex-1">
          <SearchIcon
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <span className="sr-only">{t("noteChrome.searchMedia")}</span>
          <input
            type="search"
            value={query}
            placeholder={t("noteChrome.searchMedia")}
            className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-xs outline-none [&::-webkit-search-cancel-button]:hidden placeholder:text-muted-foreground transition-colors focus-visible:border-foreground/45"
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <Select
          label={t("noteChrome.filterMedia")}
          value={filter}
          options={[
            { value: "all", label: t("noteChrome.allAssets") },
            { value: "used", label: t("noteChrome.used") },
            { value: "unused", label: t("noteChrome.unused") },
            { value: "duplicates", label: t("noteChrome.reused") },
          ]}
          onChange={setFilter}
        />
        <Select
          label={t("noteChrome.sortMedia")}
          value={sort}
          options={[
            { value: "recent", label: t("noteChrome.recent") },
            { value: "size", label: t("noteChrome.largest") },
            { value: "usage", label: t("noteChrome.mostUsed") },
          ]}
          onChange={setSort}
        />
      </div>
      {failed ? (
        <p className="p-6 text-center text-sm text-destructive">
          {t("noteChrome.mediaLoadFailed")}
        </p>
      ) : blobs === null ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          {t("noteChrome.loadingMedia")}
        </p>
      ) : blobs.length === 0 ? (
        <EmptyState
          colors={EMPTY_STATE_COLORS}
          style={COMPACT_EMPTY_STATE_STYLE}
          illustration={<UploadIllustration />}
          title={t("noteChrome.noMedia")}
          actions={[{ id: "upload", label: t("noteChrome.uploadFirst"), onClick: onUpload }]}
        />
      ) : items.length === 0 ? (
        <EmptyState
          colors={EMPTY_STATE_COLORS}
          style={COMPACT_EMPTY_STATE_STYLE}
          illustration={<SearchIllustration />}
          title={t("noteChrome.noMediaMatch")}
        />
      ) : (
        <ul className="grid max-h-[52dvh] list-none grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5 overflow-y-auto p-3.5">
          {items.map((item) => (
            <li key={item.contentHash}>
              <button
                type="button"
                aria-pressed={item.isCurrent}
                className={cn(
                  "group/media block w-full overflow-hidden rounded-md border bg-muted text-left outline-none transition-colors hover:border-foreground/30 focus-visible:border-foreground",
                  item.isCurrent ? "border-foreground/60" : "border-border",
                )}
                onClick={() => onSelect(item)}
              >
                <span className="relative block">
                  <CoverPickerPreview blob={item} />
                  <span className="absolute left-1.5 top-1.5 flex flex-wrap gap-1">
                    {item.isCurrent && (
                      <span className="rounded bg-background/90 px-1.5 py-0.5 text-[9px] font-medium text-foreground shadow-sm">
                        {t("noteChrome.currentCover")}
                      </span>
                    )}
                    {item.isUsed && (
                      <span className="rounded bg-background/90 px-1.5 py-0.5 text-[9px] text-muted-foreground shadow-sm">
                        {item.isDuplicate ? t("noteChrome.reused") : t("noteChrome.used")}{" "}
                        {item.usageCount}×
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex flex-col gap-0.5 px-2 py-1.5">
                  {item.name !== "" && (
                    <span className="truncate text-[11px] text-foreground" title={item.name}>
                      {item.name}
                    </span>
                  )}
                  <span className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
                    <span className="truncate">
                      {item.mimeType.replace("image/", "").toUpperCase()}
                    </span>
                    <span className="shrink-0">{Math.ceil(item.byteSize / 1024)} KB</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function CoverPickerPreview({ blob }: { blob: MediaBlobPayload }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void resolveImageBlobUrl(blob.contentHash, blob.mimeType)
      .then((resolved) => {
        if (active) setUrl(resolved);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
    };
  }, [blob.contentHash, blob.mimeType]);
  return url ? (
    <img
      src={url}
      alt=""
      loading="lazy"
      className="h-24 w-full object-cover transition-transform duration-150 ease-out group-hover/media:scale-[1.02] motion-reduce:transition-none"
    />
  ) : (
    <span className="block h-24 w-full bg-muted" aria-hidden="true" />
  );
}
