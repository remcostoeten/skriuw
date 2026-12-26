import type { EditorView } from "prosemirror-view";
import { commitOperations } from "@/store/commit";
import type { MediaBlobPayload } from "@/platform/ports/media";
import { storeNoteImage } from "@/platform/runtime/commands";
import { registerPendingWork } from "@/store/pending-work";
import { noop } from "@skriuw/shared/helpers/noop";
import { showToast } from "@/shared/ui/toast";
import { UnsupportedMediaError } from "@/platform/browser/media";
import {
  AUDIO_ACCEPT,
  DOCUMENT_ACCEPT,
  isDocumentFileName,
  isDocumentMime,
} from "@/platform/browser/media-types";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { productSchema } from "../schema";
import { setMediaUploadState } from "./upload-state";
import { t } from "@/shared/i18n/translate";

type ImageDimensions = {
  width: number;
  height: number;
};

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const PICKER_ABANDON_MS = 60_000;

const inFlightPersists = new Set<Promise<void>>();

registerPendingWork(() => Promise.all(inFlightPersists).then(() => undefined));

function collectFiles(transfer: DataTransfer | null, mimePrefix: string): File[] {
  if (!transfer) {
    return [];
  }
  const itemFiles = [...transfer.items].flatMap((item) => {
    if (item.kind !== "file" || !item.type.startsWith(mimePrefix)) {
      return [];
    }
    const file = item.getAsFile();
    return file ? [file] : [];
  });
  if (itemFiles.length > 0) {
    return itemFiles;
  }
  return [...transfer.files].filter((file) => file.type.startsWith(mimePrefix));
}

function isDocumentFile(file: File): boolean {
  return isDocumentMime(file.type) || isDocumentFileName(file.name);
}

/** Dropped or pasted files kept as attachments: documents and audio. */
export function collectAttachmentFiles(transfer: DataTransfer | null): File[] {
  return [...(transfer?.files ?? [])].filter(
    (file) => file.type.startsWith("audio/") || isDocumentFile(file),
  );
}

export function collectImageFiles(transfer: DataTransfer | null): File[] {
  return collectFiles(transfer, "image/");
}

export function collectVideoFiles(transfer: DataTransfer | null): File[] {
  return collectFiles(transfer, "video/");
}

/**
 * Opens the platform file chooser and yields the chosen image files. The input
 * is detached again once the choice resolves, so repeated picks never stack up
 * hidden nodes in the document.
 */
export function pickImageFiles(onPicked: (files: readonly File[]) => void): void {
  pickMediaFiles("image/*", onPicked);
}

export function pickVideoFiles(onPicked: (files: readonly File[]) => void): void {
  pickMediaFiles(VIDEO_ACCEPT, onPicked);
}

export const VIDEO_ACCEPT = "video/mp4,video/webm,video/quicktime,.mov";

export type StoredMediaKind = "video" | "audio" | "file";

export const MEDIA_ACCEPT: Record<StoredMediaKind, string> = {
  video: VIDEO_ACCEPT,
  audio: AUDIO_ACCEPT,
  file: DOCUMENT_ACCEPT,
};

function pickMediaFiles(accept: string, onPicked: (files: readonly File[]) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = true;
  input.hidden = true;
  document.body.append(input);
  let abandonTimer: number | undefined;
  function detach(): void {
    window.clearTimeout(abandonTimer);
    window.removeEventListener("focus", scheduleAbandon);
    input.remove();
  }
  // iOS standalone PWAs refocus the window before `change` fires, and older
  // WebKitGTK never dispatches `cancel`; only a long-abandoned picker is reaped.
  function scheduleAbandon(): void {
    window.clearTimeout(abandonTimer);
    abandonTimer = window.setTimeout(detach, PICKER_ABANDON_MS);
  }
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    detach();
    onPicked(files);
  });
  input.addEventListener("cancel", detach);
  window.addEventListener("focus", scheduleAbandon);
  input.click();
}

/**
 * Inserts one `image_ref` node per file synchronously, then registers each
 * blob in the background. The keystroke path never waits on hashing or disk;
 * the node view upgrades from its loading state once the attach operation
 * lands in the store.
 */
export function insertImages(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  files: readonly File[],
  position: number | null,
): boolean {
  const imageRef = productSchema.nodes.image_ref;
  if (!imageRef || files.length === 0) {
    return false;
  }
  let transaction = view.state.tr;
  let insertAt = position;
  const inserted: { id: string; file: File }[] = [];
  for (const file of files) {
    const id = crypto.randomUUID();
    const node = imageRef.create({ id, alt: file.name.replace(/\.[a-z0-9]+$/i, "") });
    if (insertAt === null) {
      transaction = transaction.replaceSelectionWith(node, false);
    } else {
      transaction = transaction.insert(insertAt, node);
      insertAt += node.nodeSize;
    }
    inserted.push({ id, file });
  }
  view.dispatch(transaction);
  for (const { id, file } of inserted) {
    persistMediaFile(store, noteId, id, file);
  }
  return true;
}

/**
 * Inserts one stored `media` node per file synchronously, mirroring
 * `insertImages`: the node renders a loading shell until its attach operation
 * lands in the store.
 */
function insertStoredMedia(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  files: readonly File[],
  position: number | null,
  kindOf: (file: File) => StoredMediaKind,
): boolean {
  const media = productSchema.nodes.media;
  if (!media || files.length === 0) {
    return false;
  }
  let transaction = view.state.tr;
  let insertAt = position;
  const inserted: { id: string; file: File }[] = [];
  for (const file of files) {
    const id = crypto.randomUUID();
    const node = media.create({ kind: kindOf(file), refId: id, title: file.name });
    if (insertAt === null) {
      transaction = transaction.replaceSelectionWith(node, false);
    } else {
      transaction = transaction.insert(insertAt, node);
      insertAt += node.nodeSize;
    }
    inserted.push({ id, file });
  }
  view.dispatch(transaction);
  for (const { id, file } of inserted) {
    persistMediaFile(store, noteId, id, file);
  }
  return true;
}

export function insertVideos(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  files: readonly File[],
  position: number | null,
): boolean {
  return insertStoredMedia(store, view, noteId, files, position, () => "video");
}

/** Attaches documents as file cards and audio as players. */
export function insertAttachments(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  files: readonly File[],
  position: number | null,
): boolean {
  return insertStoredMedia(store, view, noteId, files, position, (file) =>
    isDocumentFile(file) ? "file" : "audio",
  );
}

/**
 * Adds an existing workspace asset to this note without copying its blob.
 * Attachment metadata remains note-scoped, while the content hash continues
 * to point at the library's single content-addressed file.
 */
export function insertLibraryMedia(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  kind: "image" | "video",
  blob: MediaBlobPayload,
): boolean {
  if (!blob.mimeType.startsWith(`${kind}/`)) {
    return false;
  }
  const state = store.getState();
  const existing = [...state.images.values()].find(
    (image) => image.noteId === noteId && image.contentHash === blob.contentHash,
  );
  const known =
    existing ?? [...state.images.values()].find((image) => image.contentHash === blob.contentHash);
  const id = existing?.id ?? crypto.randomUUID();
  const node =
    kind === "image"
      ? productSchema.nodes.image_ref?.create({ id, alt: "" })
      : productSchema.nodes.media?.create({ kind: "video", refId: id, title: "Video" });
  if (!node) {
    return false;
  }
  view.dispatch(view.state.tr.replaceSelectionWith(node, false).scrollIntoView());
  if (!existing) {
    void commitOperations(store, [
      {
        type: "attach_image",
        image: {
          id,
          noteId,
          contentHash: blob.contentHash,
          mimeType: blob.mimeType,
          byteSize: blob.byteSize,
          width: known?.width ?? null,
          height: known?.height ?? null,
          createdAt: Date.now(),
        },
      },
    ]).catch((error) => {
      console.error("media library attachment rejected", error);
    });
  }
  return true;
}

/**
 * Hashes and registers one media file in the background, keeping the
 * keystroke path free from disk and IPC work. Shutdown waits on the
 * in-flight set via `registerPendingWork`.
 */
export function persistMediaFile(
  store: RendererStore,
  noteId: string,
  id: string,
  file: File,
): void {
  const task = persistImage(store, noteId, id, file);
  inFlightPersists.add(task);
  void task.finally(() => inFlightPersists.delete(task));
}

function isHeicFile(file: File): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function mediaLimit(file: File) {
  if (file.type.startsWith("video/") || /\.mov$/i.test(file.name)) {
    return { tooLarge: "editor.videoTooLarge", limit: MAX_VIDEO_BYTES } as const;
  }
  if (file.type.startsWith("audio/")) {
    return { tooLarge: "editor.recordingTooLarge", limit: MAX_AUDIO_BYTES } as const;
  }
  if (isDocumentFile(file)) {
    return { tooLarge: "editor.fileTooLarge", limit: MAX_DOCUMENT_BYTES } as const;
  }
  return { tooLarge: "editor.imageTooLarge", limit: MAX_IMAGE_BYTES } as const;
}

/**
 * Why a picked or dropped file cannot be stored, checked before any bytes are
 * read so an oversized video never lands in memory. Null when it may proceed.
 */
export function mediaFileProblem(file: File): string | null {
  if (isHeicFile(file)) {
    return t("editor.heicUnsupported");
  }
  const { tooLarge, limit } = mediaLimit(file);
  if (file.size > limit) {
    return t(tooLarge, { size: formatMegabytes(file.size), limit: formatMegabytes(limit) });
  }
  return null;
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof Error) && !(error instanceof DOMException)) {
    return false;
  }
  return error.name === "QuotaExceededError" || /quota/i.test(error.message);
}

/** A short, user-facing reason for a failed media store. */
export function describeMediaFailure(error: unknown): { title: string; message: string } {
  if (isQuotaError(error)) {
    return {
      title: t("editor.storageFull"),
      message: t("editor.freeSpace"),
    };
  }
  if (error instanceof UnsupportedMediaError) {
    return { title: t("editor.unsupportedFile"), message: error.message };
  }
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return {
    title: t("editor.mediaSaveFailed"),
    message: t("editor.fileSaveFailed", { detail }),
  };
}

async function persistImage(
  store: RendererStore,
  noteId: string,
  id: string,
  file: File,
): Promise<void> {
  const problem = mediaFileProblem(file);
  if (problem) {
    setMediaUploadState(id, { status: "failed", message: problem, retry: null });
    showToast({ message: t("editor.cannotAddFile"), description: problem });
    return;
  }
  setMediaUploadState(id, {
    status: "saving",
    label: t("editor.savingSize", { size: formatMegabytes(file.size) }),
  });
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dimensions = file.type.startsWith("image/") ? await readDimensions(file) : null;
    const stored = await storeNoteImage(bytes);
    const committed = commitOperations(store, [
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
          createdAt: Date.now(),
        },
      },
    ]);
    setMediaUploadState(id, null);
    await committed;
  } catch (error) {
    console.error("media attach rejected", error);
    const failure = describeMediaFailure(error);
    const retry =
      error instanceof UnsupportedMediaError
        ? null
        : () => persistMediaFile(store, noteId, id, file);
    setMediaUploadState(id, { status: "failed", message: failure.message, retry });
    showToast({ message: failure.title, description: failure.message });
  }
}

async function readDimensions(file: File): Promise<ImageDimensions | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dimensions;
  } catch {
    noop();
    return null;
  }
}
