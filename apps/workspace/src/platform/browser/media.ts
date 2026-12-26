import type { MediaBlobPayload } from "@/platform/ports/media";
import type { StoredImagePayload } from "@skriuw/renderer-core/bridge/port";
import { isInertSvg } from "./inert-svg";
import { isAudioOnlyMp4, isAudioOnlyWebm, sniffDocumentMime } from "./media-sniff";
import { AUDIO_TYPES, DOCUMENT_TYPES } from "./media-types";
import { activeBlobsDirectory } from "./workspace-slot";

/**
 * Browser-runtime media blob store. Mirrors the desktop `skriuw-images`
 * crate: content-addressed `<sha256-hex>.<ext>` files, format-validated by
 * magic bytes, kept in one flat OPFS directory per workspace. Blobs never
 * touch SQLite.
 */
const SWEEP_MINIMUM_BLOB_AGE_MS = 60_000;

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "image/svg+xml": "svg",
  ...Object.fromEntries(
    [...AUDIO_TYPES, ...DOCUMENT_TYPES].map(({ mimeType, extension }) => [mimeType, extension]),
  ),
};

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis"]);
const HEIF_BRANDS = new Set(["mif1", "msf1", "heif"]);

/** Formats the sniffer recognises but the workspace cannot store or render. */
export const UNSTORABLE_MEDIA_MIMES = new Set(["image/heic", "image/heif"]);

export class UnsupportedMediaError extends Error {
  override name = "UnsupportedMediaError";
}

let persistenceRequested = false;

const MIME_BY_EXTENSION = Object.fromEntries(
  Object.entries(EXTENSION_BY_MIME).map(([mime, extension]) => [extension, mime]),
);

/**
 * Must stay in sync with `sniff_mime` in `crates/skriuw-images/src/lib.rs`.
 * The ISO-BMFF branch reads the major brand so HEIC photos and QuickTime
 * movies are not mistaken for MP4.
 */
export function sniffMediaMime(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (startsWithText(bytes, "GIF87a") || startsWithText(bytes, "GIF89a")) {
    return "image/gif";
  }
  if (bytes.length >= 12 && startsWithText(bytes, "RIFF") && textAt(bytes, 8, 4) === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 12 && textAt(bytes, 4, 4) === "ftyp") {
    const mime = isoBrandMime(textAt(bytes, 8, 4));
    return mime === "video/mp4" && isAudioOnlyMp4(bytes) ? "audio/mp4" : mime;
  }
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) && containsWebmDoctype(bytes)) {
    return isAudioOnlyWebm(bytes) ? "audio/webm" : "video/webm";
  }
  if (startsWithText(bytes, "OggS")) {
    return "audio/ogg";
  }
  if (bytes.length >= 12 && startsWithText(bytes, "RIFF") && textAt(bytes, 8, 4) === "WAVE") {
    return "audio/wav";
  }
  if (startsWithText(bytes, "ID3") || isMpegFrame(bytes)) {
    return "audio/mpeg";
  }
  const documentMime = sniffDocumentMime(bytes);
  if (documentMime) {
    return documentMime;
  }
  if (isInertSvg(bytes)) {
    return "image/svg+xml";
  }
  return null;
}

function isMpegFrame(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && [0xfb, 0xf3, 0xf2].includes(bytes[1] ?? 0);
}

function isoBrandMime(brand: string): string {
  if (HEIC_BRANDS.has(brand)) {
    return "image/heic";
  }
  if (HEIF_BRANDS.has(brand)) {
    return "image/heif";
  }
  if (brand === "qt  ") {
    return "video/quicktime";
  }
  if (brand === "M4A " || brand === "M4B ") {
    return "audio/mp4";
  }
  return "video/mp4";
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte);
}

function startsWithText(bytes: Uint8Array, text: string): boolean {
  return textAt(bytes, 0, text.length) === text;
}

function textAt(bytes: Uint8Array, offset: number, length: number): string {
  return new TextDecoder().decode(bytes.subarray(offset, offset + length));
}

function containsWebmDoctype(bytes: Uint8Array): boolean {
  const haystack = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 64)));
  return haystack.includes("webm");
}

async function blobsDirectory(): Promise<FileSystemDirectoryHandle> {
  if (typeof navigator.storage?.getDirectory !== "function") {
    throw new Error("This browser does not support private file storage (OPFS).");
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(activeBlobsDirectory(), { create: true });
}

function blobFileName(contentHash: string, mimeType: string): string {
  return `${contentHash}.${EXTENSION_BY_MIME[mimeType] ?? "img"}`;
}

function validateContentHash(value: string): void {
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new Error("invalid content hash");
  }
}

async function contentHashOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function writeThroughWorker(fileName: string, buffer: ArrayBuffer): Promise<void> {
  const worker = new Worker(new URL("./media-write-worker.ts", import.meta.url), {
    type: "module",
    name: "skriuw-media-write",
  });
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ ok: boolean; message?: string }>) => {
      worker.terminate();
      if (event.data.ok) resolve();
      else reject(new Error(event.data.message ?? "media write failed"));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "media write worker failed"));
    };
    worker.postMessage({ directory: activeBlobsDirectory(), fileName, buffer }, [buffer]);
  });
}

/**
 * A WebM or MP4 recorded as video before audio was told apart keeps that type,
 * so a synced blob lands under the name its note asks for.
 */
function recordedMime(sniffed: string | null, recorded: string | undefined): string | null {
  if (sniffed === "audio/webm" && recorded === "video/webm") return recorded;
  if (sniffed === "audio/mp4" && recorded === "video/mp4") return recorded;
  return sniffed;
}

export async function storeBrowserMediaBlob(
  bytes: Uint8Array,
  recorded?: string,
): Promise<StoredImagePayload> {
  const mimeType = recordedMime(sniffMediaMime(bytes), recorded);
  if (!mimeType) {
    throw new UnsupportedMediaError(
      "This file type isn’t supported. Use an image, MP4, WebM, MOV, an audio file, a PDF or an office document.",
    );
  }
  if (UNSTORABLE_MEDIA_MIMES.has(mimeType)) {
    throw new UnsupportedMediaError("HEIC photos aren’t supported yet. Convert to JPEG and retry.");
  }
  const contentHash = await contentHashOf(bytes);
  const directory = await blobsDirectory();
  const handle = await directory.getFileHandle(blobFileName(contentHash, mimeType), {
    create: true,
  });
  const existing = await handle.getFile();
  if (existing.size !== bytes.byteLength) {
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    if (typeof handle.createWritable === "function") {
      const writable = await handle.createWritable();
      await writable.write(buffer);
      await writable.close();
    } else {
      await writeThroughWorker(blobFileName(contentHash, mimeType), buffer);
    }
  }
  void requestMediaPersistenceOnce();
  return { contentHash, mimeType, byteSize: bytes.byteLength };
}

/**
 * Asks the browser once per session to exempt this origin from eviction, the
 * first time media lands in OPFS. Media is the bulk of what eviction destroys.
 */
export async function requestMediaPersistenceOnce(): Promise<void> {
  if (persistenceRequested || typeof navigator.storage?.persist !== "function") {
    return;
  }
  persistenceRequested = true;
  try {
    if (!(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch (error) {
    console.error("media storage persistence request failed", error);
  }
}

/**
 * Returns the stored blob as a `File` handle. Object URLs made from it
 * stream from disk on demand, so playback never copies the file into memory.
 */
export async function browserMediaFile(contentHash: string, mimeType: string): Promise<File> {
  validateContentHash(contentHash);
  const directory = await blobsDirectory();
  const handle = await directory.getFileHandle(blobFileName(contentHash, mimeType));
  return handle.getFile();
}

export async function readBrowserMediaBlob(
  contentHash: string,
  mimeType: string,
): Promise<ArrayBuffer> {
  const file = await browserMediaFile(contentHash, mimeType);
  return file.arrayBuffer();
}

export async function listBrowserMediaBlobs(): Promise<MediaBlobPayload[]> {
  const directory = await blobsDirectory();
  const entries: MediaBlobPayload[] = [];
  for await (const handle of directory.values()) {
    if (handle.kind !== "file") continue;
    const separator = handle.name.indexOf(".");
    if (separator === -1) continue;
    const contentHash = handle.name.slice(0, separator);
    const mimeType = MIME_BY_EXTENSION[handle.name.slice(separator + 1)];
    if (!mimeType || !/^[0-9a-f]{64}$/.test(contentHash)) continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    entries.push({
      contentHash,
      mimeType,
      byteSize: file.size,
      modifiedAtMs: file.lastModified,
    });
  }
  return entries.sort(
    (left, right) =>
      right.modifiedAtMs - left.modifiedAtMs || left.contentHash.localeCompare(right.contentHash),
  );
}

export async function deleteBrowserMediaBlob(contentHash: string, mimeType: string): Promise<void> {
  validateContentHash(contentHash);
  const directory = await blobsDirectory();
  await directory.removeEntry(blobFileName(contentHash, mimeType));
}

/**
 * Deletes blobs whose hash is not in `liveContentHashes`. Files younger than
 * one minute survive, matching the desktop safety margin for blobs written
 * just before their registering operation commits.
 */
export async function sweepBrowserMediaBlobs(
  liveContentHashes: readonly string[],
): Promise<number> {
  const live = new Set(liveContentHashes);
  const now = Date.now();
  let removed = 0;
  for (const entry of await listBrowserMediaBlobs()) {
    if (live.has(entry.contentHash)) continue;
    if (now - entry.modifiedAtMs < SWEEP_MINIMUM_BLOB_AGE_MS) continue;
    await deleteBrowserMediaBlob(entry.contentHash, entry.mimeType);
    removed += 1;
  }
  return removed;
}
