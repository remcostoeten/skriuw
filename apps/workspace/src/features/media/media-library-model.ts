import { t } from "@/shared/i18n/translate";
import { attachmentType } from "@/platform/browser/media-types";
import type { MediaBlobPayload } from "@/platform/ports/media";
import type { MediaMetadata, WorkspaceImage } from "@skriuw/renderer-core/contracts/workspace";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";

/** Mirrors `MAX_MEDIA_NAME_BYTES` in `skriuw-domain`. */
export const MEDIA_NAME_MAX_BYTES = 200;

/** Mirrors `MAX_MEDIA_ALT_BYTES` in `skriuw-domain`. */
export const MEDIA_ALT_MAX_BYTES = 1000;

/** Mirrors `MAX_MEDIA_FOLDER_BYTES` in `skriuw-domain`. */
export const MEDIA_FOLDER_MAX_BYTES = 120;

export type MediaUsage = {
  noteId: string;
  title: string;
  count: number;
  surface: "note" | "journal";
  placement: "inline" | "cover";
};

export type MediaLibraryEntry = {
  contentHash: string;
  name: string;
  alt: string;
  folder: string;
  mimeType: string;
  byteSize: number;
  modifiedAt: number;
  createdAt: number | null;
  width: number | null;
  height: number | null;
  usages: MediaUsage[];
  missingBlob: boolean;
};

type MediaNode = {
  title: string;
  parentId: string | null;
  coverImageId?: string | null;
};

type MediaDocument = {
  documentJson: unknown;
};

const FORMAT_LABELS: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/gif": "GIF",
  "image/webp": "WebP",
  "image/svg+xml": "SVG",
  "video/mp4": "MP4",
  "video/webm": "WebM",
};

export function imageFormatLabel(mimeType: string): string {
  return (
    FORMAT_LABELS[mimeType] ??
    attachmentType(mimeType)?.label ??
    (isVideoMime(mimeType) ? t("settingsMedia.video") : t("settingsMedia.image"))
  );
}

export function isVideoMime(mimeType: string): boolean {
  return mimeType.startsWith("video/");
}

export function isAudioMime(mimeType: string): boolean {
  return mimeType.startsWith("audio/");
}

/** Whether a stored file has a picture or a frame to show. */
export function isVisualMime(mimeType: string): boolean {
  return mimeType.startsWith("image/") || isVideoMime(mimeType);
}

/**
 * Merges the on-disk blob listing with workspace image references into one
 * library view. Blobs without references appear as unused; references whose
 * blob file is gone are kept and flagged so the damage is visible.
 */
export function projectMediaLibrary(
  blobs: readonly MediaBlobPayload[],
  images: ReadonlyMap<string, WorkspaceImage>,
  nodes: ReadonlyMap<string, MediaNode>,
  documents: ReadonlyMap<string, MediaDocument> = new Map(),
  metadata: ReadonlyMap<string, MediaMetadata> = new Map(),
): MediaLibraryEntry[] {
  const usageByHash = new Map<string, Map<string, MediaUsage>>();
  const referenceMeta = new Map<
    string,
    {
      mimeType: string;
      byteSize: number;
      createdAt: number;
      width: number | null;
      height: number | null;
    }
  >();
  for (const image of images.values()) {
    const node = nodes.get(image.noteId);
    const surface = node?.parentId === JOURNAL_ROOT_ID ? "journal" : "note";
    const perHash = usageByHash.get(image.contentHash) ?? new Map<string, MediaUsage>();
    const inlineCount =
      imageReferenceCounts(documents.get(image.noteId)?.documentJson).get(image.id) ?? 0;
    if (inlineCount > 0) {
      addUsage(perHash, {
        noteId: image.noteId,
        title: node?.title ?? t("settingsMedia.untitledNote"),
        count: inlineCount,
        surface,
        placement: "inline",
      });
    }
    if (node?.coverImageId === image.id) {
      addUsage(perHash, {
        noteId: image.noteId,
        title: node.title,
        count: 1,
        surface,
        placement: "cover",
      });
    }
    usageByHash.set(image.contentHash, perHash);
    const meta = referenceMeta.get(image.contentHash);
    referenceMeta.set(image.contentHash, {
      mimeType: image.mimeType,
      byteSize: image.byteSize,
      createdAt: Math.max(meta?.createdAt ?? 0, image.createdAt),
      width: image.width ?? meta?.width ?? null,
      height: image.height ?? meta?.height ?? null,
    });
  }

  function usagesFor(contentHash: string): MediaUsage[] {
    const perHash = usageByHash.get(contentHash);
    if (!perHash) {
      return [];
    }
    return [...perHash.values()].sort(
      (left, right) =>
        left.title.localeCompare(right.title) || left.placement.localeCompare(right.placement),
    );
  }

  const entries: MediaLibraryEntry[] = blobs.map((blob) => {
    const meta = referenceMeta.get(blob.contentHash);
    return {
      contentHash: blob.contentHash,
      name: metadata.get(blob.contentHash)?.name ?? "",
      alt: metadata.get(blob.contentHash)?.alt ?? "",
      folder: metadata.get(blob.contentHash)?.folder ?? "",
      mimeType: blob.mimeType,
      byteSize: blob.byteSize,
      modifiedAt: Math.max(blob.modifiedAtMs, meta?.createdAt ?? 0),
      createdAt: meta?.createdAt ?? null,
      width: meta?.width ?? null,
      height: meta?.height ?? null,
      usages: usagesFor(blob.contentHash),
      missingBlob: false,
    };
  });

  const onDisk = new Set(blobs.map((blob) => blob.contentHash));
  for (const [contentHash, meta] of referenceMeta) {
    if (onDisk.has(contentHash)) {
      continue;
    }
    entries.push({
      contentHash,
      name: metadata.get(contentHash)?.name ?? "",
      alt: metadata.get(contentHash)?.alt ?? "",
      folder: metadata.get(contentHash)?.folder ?? "",
      mimeType: meta.mimeType,
      byteSize: meta.byteSize,
      modifiedAt: meta.createdAt,
      createdAt: meta.createdAt,
      width: meta.width,
      height: meta.height,
      usages: usagesFor(contentHash),
      missingBlob: true,
    });
  }

  return entries.sort(
    (left, right) =>
      right.modifiedAt - left.modifiedAt || left.contentHash.localeCompare(right.contentHash),
  );
}

function addUsage(usages: Map<string, MediaUsage>, usage: MediaUsage): void {
  const key = `${usage.noteId}\0${usage.surface}\0${usage.placement}`;
  const current = usages.get(key);
  usages.set(key, current ? { ...current, count: current.count + usage.count } : usage);
}

const NO_IMAGE_REFERENCES: ReadonlyMap<string, number> = new Map();
const imageReferenceCountsByDocument = new WeakMap<object, ReadonlyMap<string, number>>();

function imageReferenceCounts(documentJson: unknown): ReadonlyMap<string, number> {
  if (!documentJson || typeof documentJson !== "object") return NO_IMAGE_REFERENCES;
  const cached = imageReferenceCountsByDocument.get(documentJson);
  if (cached) return cached;
  const counts = new Map<string, number>();
  collectImageReferences(documentJson, counts);
  imageReferenceCountsByDocument.set(documentJson, counts);
  return counts;
}

function collectImageReferences(value: unknown, counts: Map<string, number>): void {
  if (!value || typeof value !== "object") return;
  const record = value as { type?: unknown; attrs?: unknown; content?: unknown };
  const attrs =
    record.attrs !== null && typeof record.attrs === "object"
      ? (record.attrs as { id?: unknown; refId?: unknown })
      : null;
  const imageId =
    record.type === "image_ref" ? attrs?.id : record.type === "media" ? attrs?.refId : undefined;
  if (typeof imageId === "string") counts.set(imageId, (counts.get(imageId) ?? 0) + 1);
  if (Array.isArray(record.content)) {
    for (const child of record.content) collectImageReferences(child, counts);
  }
}

export function isUnusedMedia(entry: MediaLibraryEntry): boolean {
  return entry.usages.length === 0;
}

export function countUnusedMedia(entries: readonly MediaLibraryEntry[]): number {
  return entries.filter(isUnusedMedia).length;
}

/** Where a file sits in a note, in the active language. */
export function mediaPlacementLabel(placement: MediaUsage["placement"]): string {
  return t(placement === "cover" ? "media.placementCover" : "media.placementInline");
}

export function describeMediaUsage(entry: MediaLibraryEntry): string {
  if (entry.usages.length === 0) {
    return t("settingsMedia.notUsed");
  }
  const references = entry.usages.reduce((total, usage) => total + usage.count, 0);
  const shown = entry.usages
    .slice(0, 3)
    .map((usage) => `${usage.title} (${mediaPlacementLabel(usage.placement)})`)
    .join(", ");
  const more =
    entry.usages.length > 3 ? t("settingsMedia.andMore", { count: entry.usages.length - 3 }) : "";
  const times =
    references === 1
      ? t("settingsMedia.once")
      : t("settingsMedia.timesUsed", { count: references });
  return t("settingsMedia.usedIn", { times, shown, more });
}

/**
 * @name listMediaFolders
 * @description Returns every folder that holds at least one file, with its
 * file count, sorted by name.
 *
 * @example
 * listMediaFolders(entries); // [{ name: "Cars", count: 4 }]
 */
export function listMediaFolders(
  entries: readonly MediaLibraryEntry[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.folder !== "") counts.set(entry.folder, (counts.get(entry.folder) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * @name selectMediaRange
 * @description Returns the content hashes from `anchor` to `target` inclusive,
 * in the order shown. Falls back to the target alone when the anchor is not
 * shown.
 *
 * @example
 * selectMediaRange(["a", "b", "c", "d"], "b", "d"); // ["b", "c", "d"]
 */
export function selectMediaRange(
  ordered: readonly string[],
  anchor: string | null,
  target: string,
): string[] {
  const end = ordered.indexOf(target);
  const start = anchor === null ? -1 : ordered.indexOf(anchor);
  if (end === -1) return [];
  if (start === -1) return [target];
  return ordered.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * The label shown wherever a file is listed: the name a person gave it, or a
 * stable fallback built from its format and hash prefix.
 */
export function mediaDisplayName(entry: {
  name: string;
  mimeType: string;
  contentHash: string;
}): string {
  const named = entry.name.trim();
  if (named !== "") {
    return named;
  }
  return `${imageFormatLabel(entry.mimeType)} ${entry.contentHash.slice(0, 8)}`;
}

/**
 * Clamps typed text to the byte budget the domain layer enforces, cutting on a
 * code-point boundary so a multi-byte character is never split in half.
 */
export function clampMediaText(value: string, maximumBytes: number): string {
  const trimmed = value.trim();
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).length <= maximumBytes) {
    return trimmed;
  }
  let result = "";
  let used = 0;
  for (const character of trimmed) {
    const size = encoder.encode(character).length;
    if (used + size > maximumBytes) {
      break;
    }
    result += character;
    used += size;
  }
  return result.trimEnd();
}
