import { t } from "@/shared/i18n/translate";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { projectMediaLibrary, type MediaLibraryEntry } from "@/features/media/media-library-model";
import { moveMediaToFolder, setMediaMetadata } from "@/features/media/media-metadata";
import { partitionUploads } from "@/features/media/views/model";
import type { MediaBlobPayload } from "@/platform/ports/media";
import {
  deleteMediaBlob,
  listMediaBlobs,
  revealMediaBlob,
  revealWorkspaceImages,
  storeNoteImage,
  sweepUnusedMediaBlobs,
} from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

export type MediaFields = Pick<MediaLibraryEntry, "name" | "alt">;

export type MediaLibrary = {
  entries: readonly MediaLibraryEntry[];
  status: "loading" | "ready" | "failed";
  retry: () => void;
  add: (files: readonly File[]) => void;
  remove: (entries: readonly MediaLibraryEntry[]) => void;
  sweep: () => void;
  rename: (entry: MediaLibraryEntry, fields: Partial<MediaFields>) => void;
  move: (contentHashes: readonly string[], folder: string) => void;
  reveal: (entry: MediaLibraryEntry) => void;
  revealFolder: () => void;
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

function selectMetadata(state: RendererState) {
  return state.mediaMetadata;
}

/**
 * @name useMediaLibrary
 * @description Lists every stored media file with its usages and exposes the
 * actions on them. Deletes hide their files at once and bring back the ones
 * the store refuses.
 *
 * @example
 * const library = useMediaLibrary(store);
 * library.remove([entry]);
 */
export function useMediaLibrary(store: RendererStore): MediaLibrary {
  const images = useRendererSelector(store, selectImages);
  const nodes = useRendererSelector(store, selectNodes);
  const documents = useRendererSelector(store, selectDocuments);
  const metadata = useRendererSelector(store, selectMetadata);
  const [blobs, setBlobs] = useState<readonly MediaBlobPayload[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(NOTHING_HIDDEN);
  const listingRef = useRef(0);

  function refresh(): void {
    listingRef.current += 1;
    const listing = listingRef.current;
    listMediaBlobs().then(
      (listed) => {
        if (listingRef.current !== listing) return;
        setBlobs(listed);
        setHidden(NOTHING_HIDDEN);
        setFailed(false);
      },
      (error) => {
        if (listingRef.current !== listing) return;
        console.error("media listing failed", error);
        setFailed(true);
      },
    );
  }

  useEffect(() => {
    refresh();
    return () => {
      listingRef.current += 1;
    };
  }, []);

  const projected = useMemo(
    () => (blobs === null ? [] : projectMediaLibrary(blobs, images, nodes, documents, metadata)),
    [blobs, documents, images, metadata, nodes],
  );
  const entries = useMemo(
    () =>
      hidden.size === 0 ? projected : projected.filter((entry) => !hidden.has(entry.contentHash)),
    [hidden, projected],
  );

  function add(files: readonly File[]): void {
    if (files.length === 0) return;
    void Promise.allSettled(
      files.map(async (file) => storeNoteImage(new Uint8Array(await file.arrayBuffer()))),
    ).then((results) => {
      const { stored, firstError } = partitionUploads(results);
      refresh();
      showToast(
        firstError === null
          ? { message: t("media.addedFiles", { count: stored }), durationMs: 2500 }
          : {
              message: t("media.addFilesFailed", { count: files.length - stored }),
              description: firstError,
            },
      );
    });
  }

  function remove(removed: readonly MediaLibraryEntry[]): void {
    listingRef.current += 1;
    setHidden((current) => new Set([...current, ...removed.map((entry) => entry.contentHash)]));
    void Promise.allSettled(
      removed.map((entry) => deleteMediaBlob(entry.contentHash, entry.mimeType)),
    ).then((results) => {
      const { stored, firstError } = partitionUploads(results);
      refresh();
      if (firstError === null) return;
      showToast({
        message: t("media.deleteFilesFailed", { count: removed.length - stored }),
        description: firstError,
      });
    });
  }

  function sweep(): void {
    const live = [...new Set([...images.values()].map((image) => image.contentHash))];
    sweepUnusedMediaBlobs(live).then(
      (removed) => {
        refresh();
        showToast({
          message:
            removed === 0 ? t("media.nothingDeleted") : t("media.deletedFiles", { count: removed }),
          description: removed === 0 ? t("media.recentFilesKept") : undefined,
          durationMs: 4000,
        });
      },
      (error) => {
        refresh();
        showToast({ message: t("media.deleteUnusedFailed"), description: String(error) });
      },
    );
  }

  function rename(entry: MediaLibraryEntry, fields: Partial<MediaFields>): void {
    const { name, alt } = { name: entry.name, alt: entry.alt, ...fields };
    setMediaMetadata(store, entry.contentHash, { name, alt }).catch((error) => {
      showToast({ message: t("media.saveChangeFailed"), description: String(error) });
    });
  }

  function move(contentHashes: readonly string[], folder: string): void {
    moveMediaToFolder(store, contentHashes, folder).catch((error) => {
      showToast({ message: "Could not move the files", description: String(error) });
    });
  }

  function reveal(entry: MediaLibraryEntry): void {
    revealMediaBlob(entry.contentHash, entry.mimeType).catch((error) => {
      showToast({ message: t("media.showFileFailed"), description: String(error) });
    });
  }

  function revealFolder(): void {
    revealWorkspaceImages().catch((error) => {
      showToast({ message: t("media.openFolderFailed"), description: String(error) });
    });
  }

  return {
    entries,
    status: failed ? "failed" : blobs === null ? "loading" : "ready",
    retry: refresh,
    add,
    remove,
    sweep,
    rename,
    move,
    reveal,
    revealFolder,
  };
}
