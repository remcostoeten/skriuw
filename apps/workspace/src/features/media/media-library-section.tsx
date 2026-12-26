import { formatLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { FileTile } from "@/features/media/file-tile";
import { AUDIO_ACCEPT, DOCUMENT_ACCEPT } from "@/platform/browser/media-types";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  deleteMediaBlob,
  listMediaBlobs,
  revealMediaBlob,
  revealWorkspaceImages,
  storeNoteImage,
  sweepUnusedMediaBlobs,
} from "@/platform/runtime/commands";
import type { MediaBlobPayload } from "@/platform/ports/media";
import {
  FolderInputIcon,
  FolderOpenIcon,
  PencilIcon,
  SquareCheckIcon,
  Trash2Icon,
  UploadIcon,
} from "@/shared/icons/static";
import { resolveImageBlobUrl, resolveMediaPlaybackUrl } from "@/platform/runtime/media-urls";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { cn } from "@skriuw/shared/helpers/cn";
import { Button } from "@/shared/ui/button";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { MediaLightbox } from "@/features/media/media-lightbox";
import {
  countUnusedMedia,
  describeMediaUsage,
  mediaPlacementLabel,
  imageFormatLabel,
  isUnusedMedia,
  isVideoMime,
  isVisualMime,
  listMediaFolders,
  mediaDisplayName,
  projectMediaLibrary,
  selectMediaRange,
  MEDIA_ALT_MAX_BYTES,
  MEDIA_NAME_MAX_BYTES,
  type MediaLibraryEntry,
  type MediaUsage,
} from "@/features/media/media-library-model";
import { mediaUsageDetail } from "@/features/media/media-usage";
import { formatSizeBytes } from "@/shared/format/bytes";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { moveMediaToFolder, setMediaMetadata } from "@/features/media/media-metadata";
import {
  MEDIA_DRAG_TYPE,
  MediaFolderBar,
  type FolderScope,
} from "@/features/media/media-folder-bar";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { useNearViewport } from "@/shared/viewport/use-near-viewport";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonDanger,
  settingsRow,
  settingsRowDescription,
  settingsRowDetail,
  settingsRowLabel,
  settingsSection,
  settingsSegmentGroup,
  settingsTransition,
} from "@/shared/ui/settings-controls";
import { Checkbox } from "@/shared/ui/checkbox";

const ACCEPTED_TYPES = `image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,${AUDIO_ACCEPT},${DOCUMENT_ACCEPT}`;
const PAGE_SIZE = 60;

type MediaStatus =
  | { kind: "idle" }
  | { kind: "info"; message: string }
  | { kind: "error"; message: string };

type MediaSectionProps = {
  store: RendererStore;
  onOpenReference: (usage: MediaUsage) => void;
};

function selectImages(state: RendererState) {
  return state.images;
}

function selectNodes(state: RendererState) {
  return state.sourceNodes;
}

function selectDocuments(state: RendererState) {
  return state.documents;
}

function selectMediaMetadata(state: RendererState) {
  return state.mediaMetadata;
}

type MoveTarget = { kind: "folder"; name: string } | { kind: "new" };

type ActivateModifiers = { toggle: boolean; range: boolean };

function isDeletable(entry: MediaLibraryEntry): boolean {
  return isUnusedMedia(entry) && !entry.missingBlob;
}

function inScope(entry: MediaLibraryEntry, scope: FolderScope): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "unfiled") return entry.folder === "";
  return entry.folder === scope.name;
}

type MediaFilter = "all" | "inline" | "cover" | "journal" | "unused";

const MEDIA_FILTERS: readonly { id: MediaFilter; label: string }[] = [
  {
    id: "all",
    get label() {
      return t("settingsMedia.all");
    },
  },
  {
    id: "inline",
    get label() {
      return t("settingsMedia.inline");
    },
  },
  {
    id: "cover",
    get label() {
      return t("settingsMedia.covers");
    },
  },
  {
    id: "journal",
    get label() {
      return t("settingsMedia.journal");
    },
  },
  {
    id: "unused",
    get label() {
      return t("settingsMedia.unused");
    },
  },
];

export function MediaSection({ store, onOpenReference }: MediaSectionProps) {
  const t = useT();
  const images = useRendererSelector(store, selectImages);
  const nodes = useRendererSelector(store, selectNodes);
  const documents = useRendererSelector(store, selectDocuments);
  const metadata = useRendererSelector(store, selectMediaMetadata);
  const [blobs, setBlobs] = useState<MediaBlobPayload[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [status, setStatus] = useState<MediaStatus>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [sweepArmed, setSweepArmed] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<MediaLibraryEntry | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [scope, setScope] = useState<FolderScope>({ kind: "all" });
  const [draftFolders, setDraftFolders] = useState<readonly string[]>([]);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [pendingMove, setPendingMove] = useState<readonly string[]>([]);
  const [dragging, setDragging] = useState<readonly string[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const filterBeforeSweepRef = useRef<MediaFilter>("all");
  const mountedRef = useRef(true);

  function refresh(): void {
    listMediaBlobs()
      .then((listed) => {
        if (mountedRef.current) {
          setBlobs(listed);
          setListFailed(false);
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setListFailed(true);
        }
      });
  }

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const entries = useMemo(
    () => projectMediaLibrary(blobs ?? [], images, nodes, documents, metadata),
    [blobs, documents, images, metadata, nodes],
  );
  const folders = useMemo(() => {
    const listed = listMediaFolders(entries);
    const drafts = draftFolders
      .filter((name) => !listed.some((folder) => folder.name === name))
      .map((name) => ({ name, count: 0 }));
    return [...listed, ...drafts].sort((left, right) => left.name.localeCompare(right.name));
  }, [draftFolders, entries]);
  const unfiledCount = useMemo(
    () => entries.filter((entry) => entry.folder === "").length,
    [entries],
  );
  const visibleEntries = useMemo(
    () =>
      entries.filter((entry) => {
        if (!inScope(entry, scope)) return false;
        if (filter === "all") return true;
        if (filter === "unused") return isUnusedMedia(entry);
        if (filter === "journal") {
          return entry.usages.some((usage) => usage.surface === "journal");
        }
        return entry.usages.some((usage) => usage.placement === filter);
      }),
    [entries, filter, scope],
  );
  const unusedCount = countUnusedMedia(entries);
  const shownEntries = visibleEntries.slice(0, visibleLimit);
  const shownHashes = shownEntries.map((entry) => entry.contentHash);
  const selectedEntries = useMemo(
    () => entries.filter((entry) => selected.has(entry.contentHash)),
    [entries, selected],
  );
  const deletableSelected = selectedEntries.filter(isDeletable);
  const selecting = selectMode || selectedEntries.length > 0;

  function finish(next: MediaStatus): void {
    if (mountedRef.current) {
      setStatus(next);
      setBusy(false);
    }
    refresh();
  }

  function addFiles(files: readonly File[]): void {
    if (files.length === 0) {
      return;
    }
    setBusy(true);
    Promise.all(
      files.map(async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await storeNoteImage(bytes);
      }),
    )
      .then(() => {
        finish({
          kind: "info",
          message: t("settingsMedia.addedImages", { count: files.length }),
        });
      })
      .catch((error) => {
        finish({
          kind: "error",
          message: t("settingsMedia.addFailed", { error: String(error) }),
        });
      });
  }

  function deleteEntry(entry: MediaLibraryEntry): void {
    setBusy(true);
    deleteMediaBlob(entry.contentHash, entry.mimeType)
      .then(() => {
        clearSelection();
        finish({ kind: "info", message: t("settingsMedia.imageDeleted") });
      })
      .catch((error) => {
        finish({
          kind: "error",
          message: t("settingsMedia.deleteFailed", { error: String(error) }),
        });
      });
  }

  function clearSelection(): void {
    setSelected(new Set());
    setAnchor(null);
  }

  function toggleSelected(contentHash: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(contentHash)) {
        next.add(contentHash);
      }
      return next;
    });
    setAnchor(contentHash);
  }

  function selectRange(contentHash: string): void {
    const range = selectMediaRange(shownHashes, anchor, contentHash);
    setSelected((current) => new Set([...current, ...range]));
    if (anchor === null) setAnchor(contentHash);
  }

  function activateEntry(entry: MediaLibraryEntry, modifiers: ActivateModifiers): void {
    if (modifiers.range) {
      selectRange(entry.contentHash);
    } else if (modifiers.toggle || selecting) {
      toggleSelected(entry.contentHash);
    } else {
      setPreviewEntry(entry);
    }
  }

  function selectAllShown(): void {
    setSelected(new Set(shownHashes));
  }

  function toggleSelectMode(): void {
    if (selectMode) clearSelection();
    setSelectMode(!selectMode);
  }

  function targetsFor(entry: MediaLibraryEntry): string[] {
    return selected.has(entry.contentHash) ? [...selected] : [entry.contentHash];
  }

  function moveTo(contentHashes: readonly string[], target: MoveTarget): void {
    if (target.kind === "new") {
      setPendingMove(contentHashes);
      setCreatingFolder(true);
      return;
    }
    clearSelection();
    moveMediaToFolder(store, contentHashes, target.name).catch((error) => {
      setStatus({
        kind: "error",
        message: t("settingsMedia.moveFailed", { error: String(error) }),
      });
    });
  }

  function createFolder(name: string): void {
    setCreatingFolder(false);
    if (pendingMove.length > 0) {
      moveTo(pendingMove, { kind: "folder", name });
      setPendingMove([]);
      return;
    }
    setDraftFolders((current) => (current.includes(name) ? current : [...current, name]));
    changeScope({ kind: "folder", name });
  }

  function changeCreatingFolder(creating: boolean): void {
    setCreatingFolder(creating);
    setPendingMove(creating && selected.size > 0 ? [...selected] : []);
  }

  function startDrag(entry: MediaLibraryEntry, event: DragEvent<HTMLElement>): void {
    const hashes = targetsFor(entry);
    setDragging(hashes);
    event.dataTransfer.setData(MEDIA_DRAG_TYPE, hashes.join("\n"));
    event.dataTransfer.effectAllowed = "move";
  }

  function dropOnFolder(folder: string, event: DragEvent<HTMLElement>): void {
    const carried = event.dataTransfer.getData(MEDIA_DRAG_TYPE);
    const hashes = dragging ?? (carried === "" ? [] : carried.split("\n"));
    setDragging(null);
    moveTo(hashes, { kind: "folder", name: folder });
  }

  function changeScope(next: FolderScope): void {
    setScope(next);
    setVisibleLimit(PAGE_SIZE);
    clearSelection();
  }

  function deleteSelected(): void {
    if (deletableSelected.length === 0) {
      return;
    }
    setBusy(true);
    const count = deletableSelected.length;
    Promise.all(
      deletableSelected.map((entry) => deleteMediaBlob(entry.contentHash, entry.mimeType)),
    )
      .then(() => {
        clearSelection();
        finish({
          kind: "info",
          message: t("settingsMedia.deletedImages", { count }),
        });
      })
      .catch((error) => {
        finish({
          kind: "error",
          message: t("settingsMedia.deleteFailed", { error: String(error) }),
        });
      });
  }

  function revealEntry(entry: MediaLibraryEntry): void {
    revealMediaBlob(entry.contentHash, entry.mimeType).catch((error) => {
      setStatus({
        kind: "error",
        message: t("settingsMedia.showFileFailed", { error: String(error) }),
      });
    });
  }

  function renameEntry(entry: MediaLibraryEntry, fields: { name: string; alt: string }): void {
    void setMediaMetadata(store, entry.contentHash, fields).catch((error) => {
      setStatus({
        kind: "error",
        message: t("settingsMedia.renameFailed", { error: String(error) }),
      });
    });
  }

  function changeFilter(next: MediaFilter): void {
    setFilter(next);
    setVisibleLimit(PAGE_SIZE);
    clearSelection();
  }

  function armSweep(): void {
    filterBeforeSweepRef.current = filter;
    setSweepArmed(true);
    changeFilter("unused");
  }

  function disarmSweep(): void {
    setSweepArmed(false);
    changeFilter(filterBeforeSweepRef.current);
  }

  function removeAllUnused(): void {
    setBusy(true);
    const liveContentHashes = [...new Set([...images.values()].map((image) => image.contentHash))];
    sweepUnusedMediaBlobs(liveContentHashes)
      .then((removed) => {
        finish({
          kind: "info",
          message:
            removed === 0
              ? t("settingsMedia.nothingRemovedImagesAddedInThe")
              : t("settingsMedia.removedUnused", { count: removed }),
        });
      })
      .catch((error) => {
        finish({
          kind: "error",
          message: t("settingsMedia.cleanupFailed", { error: String(error) }),
        });
      });
  }

  return (
    <section aria-label={t("settingsMedia.media")} className={settingsSection}>
      <SettingsGroup
        id="library"
        title={t("settingsMedia.library")}
        hint={t("settingsMedia.everyImageStoredInThisWorkspace")}
        keywords={t("settingsMedia.libraryKeywords")}
      >
        <SettingsRow
          label={t("settingsMedia.library")}
          detail={
            <>
              {entries.length === 1
                ? t("settingsMedia.oneFile")
                : t("settingsMedia.fileCount", { count: entries.length })}
              {unusedCount > 0 ? t("settingsMedia.unusedSuffix", { count: unusedCount }) : ""}
              {t("settingsMedia.StoredOncePerUniqueFile")}
            </>
          }
        >
          <span className="flex shrink-0 items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_TYPES}
              multiple
              className="hidden"
              onChange={(event) => {
                addFiles([...(event.currentTarget.files ?? [])]);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              className={settingsButton}
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon size={15} />
              {t("settingsMedia.addMedia")}
            </button>
            {!isBrowserRuntime() && (
              <button
                type="button"
                className={settingsButton}
                onClick={() => {
                  revealWorkspaceImages().catch((error) => {
                    console.error(t("settingsMedia.revealImagesRejected"), error);
                  });
                }}
              >
                <FolderOpenIcon size={15} />
                {t("settingsMedia.showInFileManager")}
              </button>
            )}
          </span>
        </SettingsRow>
        {unusedCount > 0 && (
          <SettingsRow
            label={t("settingsMedia.removeAllUnused")}
            detail={t("settingsMedia.deletesEveryImageThatNoNote")}
          >
            <InlineConfirm
              confirmLabel={t("settingsMedia.deleteUnused", { count: unusedCount })}
              armed={sweepArmed}
              onArmedChange={(armed) => {
                if (armed) {
                  armSweep();
                } else {
                  disarmSweep();
                }
              }}
              onConfirm={() => {
                disarmSweep();
                removeAllUnused();
              }}
              renderIdle={(arm) => (
                <Button variant="danger" disabled={busy} onClick={arm}>
                  {t("settingsMedia.removeAllUnused")}
                </Button>
              )}
            />
          </SettingsRow>
        )}
      </SettingsGroup>
      <SettingsGroup
        id="stored"
        title={t("settingsMedia.storedMedia")}
        keywords={t("settingsMedia.storedKeywords")}
      >
        {status.kind !== "idle" && (
          <p
            className={cn(
              "my-2 rounded-lg border border-theme-divider px-2.5 py-2 text-xs",
              status.kind === "error"
                ? "border-destructive/50 text-destructive"
                : "text-theme-secondary",
            )}
            role={status.kind === "error" ? "alert" : "status"}
          >
            {status.message}
          </p>
        )}
        <MediaFolderBar
          scope={scope}
          folders={folders}
          totalCount={entries.length}
          unfiledCount={unfiledCount}
          dragging={dragging !== null}
          creating={creatingFolder}
          onScopeChange={changeScope}
          onDropOn={dropOnFolder}
          onCreatingChange={changeCreatingFolder}
          onCreate={createFolder}
        />
        <div
          className="mt-2 mb-3 flex items-center gap-2"
          aria-label={t("settingsMedia.filterMedia")}
        >
          <span className={cn(settingsSegmentGroup, "overflow-x-auto")}>
            {MEDIA_FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={filter === option.id}
                className={cn(
                  "shrink-0 cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-1 text-[11.5px] text-theme-secondary hover:text-foreground aria-pressed:bg-theme-active aria-pressed:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-[13px]",
                  settingsTransition,
                )}
                onClick={() => changeFilter(option.id)}
              >
                {option.label}
              </button>
            ))}
          </span>
          <span className="ml-auto shrink-0 pl-2 text-[11px] tabular-nums text-theme-dim">
            {visibleEntries.length}
            {t("settingsMedia.ofSeparator")}
            {entries.length}
          </span>
          <button
            type="button"
            aria-pressed={selectMode}
            className={cn(
              settingsButton,
              "aria-pressed:bg-theme-active pointer-coarse:h-11 pointer-coarse:px-3.5",
            )}
            disabled={visibleEntries.length === 0 && !selectMode}
            onClick={toggleSelectMode}
          >
            <SquareCheckIcon size={14} />
            {selectMode ? t("settingsMedia.done") : t("settingsMedia.select")}
          </button>
        </div>
        {selecting && (
          <div
            className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-theme-deep px-2.5 py-2"
            aria-label={t("settingsMedia.mediaSelection")}
          >
            <span className="text-[12px] tabular-nums text-foreground" role="status">
              {selectedEntries.length === 0
                ? t("settingsMedia.clickToSelect")
                : t("settingsMedia.selectedCount", { count: selectedEntries.length })}
            </span>
            <button
              type="button"
              className={settingsButton}
              disabled={busy || shownHashes.every((hash) => selected.has(hash))}
              onClick={selectAllShown}
            >
              {t("settingsMedia.selectAllOpen")}
              {shownHashes.length})
            </button>
            {selectedEntries.length > 0 && (
              <>
                <button
                  type="button"
                  className={settingsButton}
                  disabled={busy}
                  onClick={clearSelection}
                >
                  {t("settingsMedia.clear")}
                </button>
                <MoveMenu
                  folders={folders}
                  disabled={busy}
                  onMove={(target) => moveTo([...selected], target)}
                />
                <InlineConfirm
                  size="sm"
                  confirmLabel={t("settingsMedia.deleteCount", { count: deletableSelected.length })}
                  message={t("settingsMedia.thisCannotBeUndone")}
                  onConfirm={deleteSelected}
                  renderIdle={(arm) => (
                    <button
                      type="button"
                      className={cn(settingsButton, settingsButtonDanger)}
                      disabled={busy || deletableSelected.length === 0}
                      title={
                        deletableSelected.length < selectedEntries.length
                          ? t("settingsMedia.usedFilesKept")
                          : undefined
                      }
                      onClick={arm}
                    >
                      <Trash2Icon size={13} />
                      {deletableSelected.length === selectedEntries.length
                        ? t("settingsMedia.deleteCount", { count: deletableSelected.length })
                        : t("settingsMedia.deleteUnused", { count: deletableSelected.length })}
                    </button>
                  )}
                />
              </>
            )}
          </div>
        )}
        <MediaGrid
          entries={shownEntries}
          loading={blobs === null && !listFailed}
          failed={listFailed}
          busy={busy}
          emptyMessage={
            entries.length === 0
              ? t("settingsMedia.noImagesStoredYetPasteOr")
              : scope.kind === "folder" && filter === "all"
                ? t("settingsMedia.emptyFolder")
                : t("settingsMedia.noMediaMatchesThisFilter")
          }
          onRetry={refresh}
          onOpenReference={onOpenReference}
          onActivate={activateEntry}
          onDelete={deleteEntry}
          onReveal={revealEntry}
          selected={selected}
          selecting={selecting}
          showFolder={scope.kind === "all"}
          folders={folders}
          onMove={(entry, target) => moveTo(targetsFor(entry), target)}
          onDragStart={startDrag}
          onDragEnd={() => setDragging(null)}
          onRename={renameEntry}
        />
        {visibleEntries.length > visibleLimit && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              className={settingsButton}
              onClick={() => setVisibleLimit((limit) => limit + PAGE_SIZE)}
            >
              {t("settingsMedia.showPrefix")}
              {Math.min(PAGE_SIZE, visibleEntries.length - visibleLimit)}
              {t("settingsMedia.moreOf")} {visibleEntries.length - visibleLimit}
              {t("settingsMedia.remaining")}
            </button>
          </div>
        )}
        {previewEntry !== null && (
          <MediaPreviewDialog
            entry={previewEntry}
            onClose={() => setPreviewEntry(null)}
            onOpenReference={onOpenReference}
          />
        )}
      </SettingsGroup>
    </section>
  );
}

type FolderOption = { name: string; count: number };

function MoveMenu({
  folders,
  disabled,
  onMove,
}: {
  folders: readonly FolderOption[];
  disabled: boolean;
  onMove: (target: MoveTarget) => void;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={settingsButton} disabled={disabled}>
          <FolderInputIcon size={13} />
          {t("settingsMedia.moveTo")}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {folders.map((folder) => (
          <DropdownMenuItem
            key={folder.name}
            onSelect={() => onMove({ kind: "folder", name: folder.name })}
          >
            {folder.name}
          </DropdownMenuItem>
        ))}
        {folders.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => onMove({ kind: "folder", name: "" })}>
          {t("settingsMedia.unfiled")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onMove({ kind: "new" })}>
          {t("settingsMedia.newFolder")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type MediaGridProps = {
  entries: MediaLibraryEntry[];
  loading: boolean;
  failed: boolean;
  busy: boolean;
  emptyMessage: string;
  onRetry: () => void;
  onOpenReference: (usage: MediaUsage) => void;
  onActivate: (entry: MediaLibraryEntry, modifiers: ActivateModifiers) => void;
  onDelete: (entry: MediaLibraryEntry) => void;
  onReveal: (entry: MediaLibraryEntry) => void;
  selected: ReadonlySet<string>;
  selecting: boolean;
  showFolder: boolean;
  folders: readonly FolderOption[];
  onMove: (entry: MediaLibraryEntry, target: MoveTarget) => void;
  onDragStart: (entry: MediaLibraryEntry, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onRename: (entry: MediaLibraryEntry, fields: { name: string; alt: string }) => void;
};

function MediaGrid({
  entries,
  loading,
  failed,
  busy,
  emptyMessage,
  onRetry,
  onOpenReference,
  onActivate,
  onDelete,
  onReveal,
  selected,
  selecting,
  showFolder,
  folders,
  onMove,
  onDragStart,
  onDragEnd,
  onRename,
}: MediaGridProps) {
  const t = useT();
  if (failed) {
    return (
      <div className={cn(settingsRow, "text-destructive")} role="alert">
        <span className={settingsRowLabel}>{t("settingsMedia.theMediaLibraryCouldNotBe")}</span>
        <button type="button" className={settingsButton} onClick={onRetry}>
          {t("settingsMedia.retry")}
        </button>
      </div>
    );
  }
  if (loading) {
    return (
      <p className={settingsRowDetail} role="status">
        {t("settingsMedia.loading")}
      </p>
    );
  }
  if (entries.length === 0) {
    return (
      <p className={settingsRowDetail} role="status">
        {emptyMessage}
      </p>
    );
  }
  return (
    <ul
      className="grid list-none grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3 p-0"
      aria-label={t("settingsMedia.storedMedia")}
    >
      {entries.map((entry) => (
        <MediaCard
          key={entry.contentHash}
          entry={entry}
          busy={busy}
          selected={selected.has(entry.contentHash)}
          selectedCount={selected.size}
          selecting={selecting}
          showFolder={showFolder}
          folders={folders}
          onOpenReference={onOpenReference}
          onActivate={onActivate}
          onDelete={onDelete}
          onReveal={onReveal}
          onMove={onMove}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onRename={onRename}
        />
      ))}
    </ul>
  );
}

type MediaCardProps = {
  entry: MediaLibraryEntry;
  busy: boolean;
  selected: boolean;
  selectedCount: number;
  selecting: boolean;
  showFolder: boolean;
  folders: readonly FolderOption[];
  onOpenReference: (usage: MediaUsage) => void;
  onActivate: (entry: MediaLibraryEntry, modifiers: ActivateModifiers) => void;
  onDelete: (entry: MediaLibraryEntry) => void;
  onReveal: (entry: MediaLibraryEntry) => void;
  onMove: (entry: MediaLibraryEntry, target: MoveTarget) => void;
  onDragStart: (entry: MediaLibraryEntry, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onRename: (entry: MediaLibraryEntry, fields: { name: string; alt: string }) => void;
};

function modifiersOf(event: MouseEvent): ActivateModifiers {
  return { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey };
}

function openCardMenu(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "." || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new globalThis.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + 24,
      clientY: rect.top + 24,
    }),
  );
}

function MediaCard({
  entry,
  busy,
  selected,
  selectedCount,
  selecting,
  showFolder,
  folders,
  onOpenReference,
  onActivate,
  onDelete,
  onReveal,
  onMove,
  onDragStart,
  onDragEnd,
  onRename,
}: MediaCardProps) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const unused = isUnusedMedia(entry);
  const dimensions =
    entry.width !== null && entry.height !== null
      ? `${entry.width}×${entry.height}`
      : t("settingsMedia.noDimensions");
  const moveCount = selected ? selectedCount : 1;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          draggable={!editing}
          onDragStart={(event) => onDragStart(entry, event)}
          onDragEnd={onDragEnd}
          onKeyDown={openCardMenu}
          className={cn(
            "group/card flex flex-col overflow-hidden rounded-lg border transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
            "has-[[data-media-preview]:focus-visible]:border-foreground/70 has-[[data-media-preview]:focus-visible]:bg-accent/30",
            selected
              ? "border-foreground/60 bg-theme-active"
              : "border-border hover:border-foreground/25",
          )}
        >
          <MediaPreview
            entry={entry}
            selecting={selecting}
            onOpen={(event) => onActivate(entry, modifiersOf(event))}
          />
          <div className="flex flex-1 flex-col gap-1.5 px-2.5 py-2">
            <span className="flex items-start gap-2">
              <Checkbox
                className={cn(
                  "mt-0.5 shrink-0 pointer-coarse:size-5 focus-visible:outline-none focus-visible:border-foreground focus-visible:bg-accent checked:focus-visible:border-success checked:focus-visible:bg-success/80",
                  !selecting &&
                    "opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden",
                )}
                checked={selected}
                disabled={busy}
                aria-label={t("settingsMedia.selectNamed", { name: mediaDisplayName(entry) })}
                onClick={(event) => {
                  if (event.shiftKey) {
                    event.preventDefault();
                    onActivate(entry, { toggle: false, range: true });
                  }
                }}
                onChange={() => onActivate(entry, { toggle: true, range: false })}
              />
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
                {mediaDisplayName(entry)}
              </span>
              <button
                type="button"
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:-my-2.5 pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center"
                aria-label={
                  entry.name === ""
                    ? t("settingsMedia.nameThisFile")
                    : t("settingsMedia.renameThisFile")
                }
                aria-expanded={editing}
                onClick={() => setEditing((open) => !open)}
              >
                <PencilIcon size={13} />
              </button>
              {!isBrowserRuntime() && !entry.missingBlob && (
                <button
                  type="button"
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:-my-2.5 pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center"
                  aria-label={t("settingsMedia.showNamedInFiles", {
                    name: mediaDisplayName(entry),
                  })}
                  onClick={() => onReveal(entry)}
                >
                  <FolderOpenIcon size={13} />
                </button>
              )}
            </span>
            {editing && (
              <MediaDetailsForm
                entry={entry}
                onCancel={() => setEditing(false)}
                onSubmit={(fields) => {
                  onRename(entry, fields);
                  setEditing(false);
                }}
              />
            )}
            {!editing && entry.alt !== "" && (
              <span className={settingsRowDescription}>{entry.alt}</span>
            )}
            <span className="font-mono text-[11px] text-muted-foreground">
              {imageFormatLabel(entry.mimeType)} · {formatSizeBytes(entry.byteSize)} · {dimensions}
              {entry.missingBlob ? t("settingsMedia.FileMissing") : ""}
            </span>
            <span
              className="truncate font-mono text-[10px] text-muted-foreground/70"
              title={entry.contentHash}
            >
              {entry.contentHash.slice(0, 12)} ·{" "}
              {entry.createdAt === null
                ? t("settingsMedia.notAttached")
                : new Date(entry.createdAt).toLocaleDateString(formatLocale())}
              {showFolder && entry.folder !== "" ? ` · ${entry.folder}` : ""}
            </span>
            <span className={settingsRowDescription}>{describeMediaUsage(entry)}</span>
            {entry.usages.length > 0 && (
              <span className="flex flex-wrap gap-1 pointer-coarse:gap-2">
                {entry.usages.map((usage) => (
                  <button
                    key={`${usage.noteId}-${usage.surface}-${usage.placement}`}
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-[11px] text-foreground hover:bg-accent hover:text-accent-foreground pointer-coarse:min-h-11 pointer-coarse:px-2.5 pointer-coarse:text-[13px]"
                    title={t("settingsMedia.openNamed", { title: usage.title })}
                    onClick={() => onOpenReference(usage)}
                  >
                    {usage.title}
                    <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                      {usage.surface === "journal"
                        ? t("settingsMedia.journalPlacement", {
                            placement: mediaPlacementLabel(usage.placement),
                          })
                        : mediaPlacementLabel(usage.placement)}
                    </span>
                    {usage.count > 1 && (
                      <span className="text-[9px] tabular-nums text-muted-foreground">
                        ×{usage.count}
                      </span>
                    )}
                  </button>
                ))}
              </span>
            )}
            {unused && !entry.missingBlob && (
              <span className="mt-auto pt-1">
                <InlineConfirm
                  size="sm"
                  confirmLabel={t("settingsMedia.deleteImage")}
                  onConfirm={() => onDelete(entry)}
                  renderIdle={(arm) => (
                    <button
                      type="button"
                      className={cn(settingsButton, settingsButtonDanger)}
                      disabled={busy}
                      onClick={arm}
                    >
                      <Trash2Icon size={13} />
                      {t("settingsMedia.delete")}
                    </button>
                  )}
                />
              </span>
            )}
          </div>
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onActivate(entry, { toggle: true, range: false })}>
          {selected ? t("settingsMedia.deselect") : t("settingsMedia.select")}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            {moveCount > 1
              ? t("settingsMedia.moveFilesTo", { count: moveCount })
              : t("settingsMedia.moveTo")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {folders.map((folder) => (
              <ContextMenuItem
                key={folder.name}
                disabled={moveCount === 1 && entry.folder === folder.name}
                onSelect={() => onMove(entry, { kind: "folder", name: folder.name })}
              >
                {folder.name}
              </ContextMenuItem>
            ))}
            {folders.length > 0 && <ContextMenuSeparator />}
            <ContextMenuItem
              disabled={moveCount === 1 && entry.folder === ""}
              onSelect={() => onMove(entry, { kind: "folder", name: "" })}
            >
              {t("settingsMedia.unfiled")}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => onMove(entry, { kind: "new" })}>
              {t("settingsMedia.newFolder")}
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onSelect={() => setEditing(true)}>
          {entry.name === "" ? t("settingsMedia.name") : t("settingsMedia.rename")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

type MediaDetailsFormProps = {
  entry: MediaLibraryEntry;
  onCancel: () => void;
  onSubmit: (fields: { name: string; alt: string }) => void;
};

const detailsInputClass =
  "h-7 w-full rounded border border-border bg-background px-2 text-[11px] outline-none placeholder:text-muted-foreground transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-foreground/20 focus-visible:border-foreground/40 focus-visible:bg-muted/40";

function MediaDetailsForm({ entry, onCancel, onSubmit }: MediaDetailsFormProps) {
  const t = useT();
  const [name, setName] = useState(entry.name);
  const [alt, setAlt] = useState(entry.alt);
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ name, alt });
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <label className="flex flex-col gap-0.5">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {t("settingsMedia.name")}
        </span>
        <input
          autoFocus
          type="text"
          value={name}
          maxLength={MEDIA_NAME_MAX_BYTES}
          placeholder={mediaDisplayName({ ...entry, name: "" })}
          className={detailsInputClass}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label className="flex flex-col gap-0.5">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {t("settingsMedia.description")}
        </span>
        <input
          type="text"
          value={alt}
          maxLength={MEDIA_ALT_MAX_BYTES}
          placeholder={t("settingsMedia.altTextForScreenReaders")}
          className={detailsInputClass}
          onChange={(event) => setAlt(event.currentTarget.value)}
        />
      </label>
      <span className="flex gap-1.5">
        <button type="submit" className={settingsButton}>
          {t("settingsMedia.save")}
        </button>
        <button type="button" className={settingsButton} onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </span>
    </form>
  );
}

const previewClass = "block h-28 w-full border-b border-border bg-muted object-cover";

type MediaPreviewProps = {
  entry: MediaLibraryEntry;
  selecting: boolean;
  onOpen: (event: MouseEvent) => void;
};

function MediaPreview({ entry, selecting, onOpen }: MediaPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [placeholderRef, nearViewport] = useNearViewport<HTMLSpanElement>("300px");
  const [useBlobFallback, setUseBlobFallback] = useState(false);
  useEffect(() => {
    setUseBlobFallback(false);
  }, [entry.contentHash, entry.mimeType]);
  useEffect(() => {
    if (entry.missingBlob || !nearViewport || !isVisualMime(entry.mimeType)) {
      return;
    }
    let cancelled = false;
    const resolve =
      isVideoMime(entry.mimeType) && !useBlobFallback
        ? resolveMediaPlaybackUrl
        : resolveImageBlobUrl;
    resolve(entry.contentHash, entry.mimeType)
      .then((resolved) => {
        if (!cancelled) {
          setUrl(resolved);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUrl(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [entry.contentHash, entry.mimeType, entry.missingBlob, nearViewport, useBlobFallback]);
  return (
    <span ref={placeholderRef} className="block">
      {(url || !isVisualMime(entry.mimeType)) && nearViewport ? (
        <MediaPreviewButton
          entry={entry}
          url={url ?? ""}
          selecting={selecting}
          onOpen={onOpen}
          onVideoError={() => setUseBlobFallback(true)}
        />
      ) : (
        <span
          className={previewClass}
          aria-hidden="true"
          onClick={(event) => {
            if (selecting || event.metaKey || event.ctrlKey || event.shiftKey) onOpen(event);
          }}
        />
      )}
    </span>
  );
}

type MediaPreviewButtonProps = {
  entry: MediaLibraryEntry;
  url: string;
  selecting: boolean;
  onOpen: (event: MouseEvent) => void;
  onVideoError: () => void;
};

const KIND_LABELS = {
  video: "settingsMedia.kindVideo",
  image: "settingsMedia.kindImage",
  file: "settingsMedia.kindFile",
} as const;

function MediaPreviewButton({
  entry,
  url,
  selecting,
  onOpen,
  onVideoError,
}: MediaPreviewButtonProps) {
  const t = useT();
  const kind = isVisualMime(entry.mimeType)
    ? isVideoMime(entry.mimeType)
      ? "video"
      : "image"
    : "file";
  return (
    <button
      type="button"
      data-media-preview
      className={cn(
        "block w-full outline-none select-none",
        selecting ? "cursor-pointer" : "cursor-zoom-in",
      )}
      aria-label={
        selecting
          ? t("settingsMedia.selectNamed", { name: mediaDisplayName(entry) })
          : t("settingsMedia.previewNamed", { kind: t(KIND_LABELS[kind]) })
      }
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault();
      }}
      onClick={onOpen}
    >
      {!isVisualMime(entry.mimeType) ? (
        <FileTile
          mimeType={entry.mimeType}
          name={mediaDisplayName(entry)}
          className={previewClass}
        />
      ) : isVideoMime(entry.mimeType) ? (
        <video
          className={previewClass}
          src={url}
          // A metadata-only request exposes dimensions but does not guarantee a
          // decoded frame. WebKitGTK consequently leaves gallery cards blank.
          // This is intersection-gated, so only nearby cards fetch a frame.
          preload="auto"
          draggable={false}
          muted
          playsInline
          onLoadedData={(event) => {
            // WebKitGTK does not paint a poster frame for a paused video until
            // a frame is decoded; `loadeddata` guarantees that frame exists.
            event.currentTarget.currentTime = 0.001;
          }}
          onError={onVideoError}
        />
      ) : (
        <img className={previewClass} src={url} alt={entry.alt} loading="lazy" draggable={false} />
      )}
    </button>
  );
}

function MediaPreviewDialog({
  entry,
  onClose,
  onOpenReference,
}: {
  entry: MediaLibraryEntry;
  onClose: () => void;
  onOpenReference: (usage: MediaUsage) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [useBlobFallback, setUseBlobFallback] = useState(false);
  useEffect(() => {
    let active = true;
    const resolve =
      isVideoMime(entry.mimeType) && !useBlobFallback
        ? resolveMediaPlaybackUrl
        : resolveImageBlobUrl;
    void resolve(entry.contentHash, entry.mimeType).then((resolved) => {
      if (active) setUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [entry.contentHash, entry.mimeType, useBlobFallback]);
  if (url === null) return null;
  return (
    <MediaLightbox
      open
      src={url}
      mimeType={entry.mimeType}
      byteSize={entry.byteSize}
      contentHash={entry.contentHash}
      dimensions={
        entry.width !== null && entry.height !== null ? `${entry.width} × ${entry.height}` : null
      }
      addedAt={entry.createdAt}
      usages={entry.usages.map((usage) => ({
        id: `${usage.noteId}-${usage.surface}-${usage.placement}`,
        title: usage.title,
        detail: mediaUsageDetail(usage),
        onOpen: () => {
          onClose();
          onOpenReference(usage);
        },
      }))}
      onVideoError={() => setUseBlobFallback(true)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    />
  );
}
