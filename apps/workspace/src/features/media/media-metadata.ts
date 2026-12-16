import type { MediaMetadata } from "@skriuw/renderer-core/contracts/workspace";
import {
  clampMediaText,
  MEDIA_ALT_MAX_BYTES,
  MEDIA_FOLDER_MAX_BYTES,
  MEDIA_NAME_MAX_BYTES,
} from "./media-library-model";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { commitOperations } from "@/store/commit";

type MediaFields = { name: string; alt: string; folder: string };

function mergedMetadata(
  store: RendererStore,
  contentHash: string,
  fields: Partial<MediaFields>,
  updatedAt: number,
): MediaMetadata {
  const current = store.getState().mediaMetadata.get(contentHash);
  return {
    contentHash,
    name: clampMediaText(fields.name ?? current?.name ?? "", MEDIA_NAME_MAX_BYTES),
    alt: clampMediaText(fields.alt ?? current?.alt ?? "", MEDIA_ALT_MAX_BYTES),
    folder: clampMediaText(fields.folder ?? current?.folder ?? "", MEDIA_FOLDER_MAX_BYTES),
    updatedAt,
  };
}

/**
 * @name setMediaMetadata
 * @description Records the librarian fields for one stored file. Fields left
 * out keep their stored value; blank name, alt and folder clear the record.
 *
 * @example
 * await setMediaMetadata(store, entry.contentHash, { name: "Hero" });
 */
export function setMediaMetadata(
  store: RendererStore,
  contentHash: string,
  fields: Partial<MediaFields>,
): Promise<void> {
  const metadata = mergedMetadata(store, contentHash, fields, Date.now());
  return commitOperations(store, [{ type: "set_media_metadata", metadata }]);
}

/**
 * @name moveMediaToFolder
 * @description Files every given stored file under one library folder in a
 * single commit. A blank folder moves them back to the library root.
 *
 * @example
 * await moveMediaToFolder(store, ["ab12…", "cd34…"], "Car photos");
 */
export function moveMediaToFolder(
  store: RendererStore,
  contentHashes: readonly string[],
  folder: string,
): Promise<void> {
  const updatedAt = Date.now();
  const operations = contentHashes.map((contentHash) => ({
    type: "set_media_metadata" as const,
    metadata: mergedMetadata(store, contentHash, { folder }, updatedAt),
  }));
  if (operations.length === 0) {
    return Promise.resolve();
  }
  return commitOperations(store, operations);
}
