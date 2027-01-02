import { t } from "@/shared/i18n/translate";
import {
  imageFormatLabel,
  isUnusedMedia,
  type MediaLibraryEntry,
  type MediaUsage,
} from "@/features/media/media-library-model";
import { formatSizeBytes } from "@/shared/format/bytes";

export type MediaFilter = "all" | "inline" | "cover" | "journal" | "unused";

export const MEDIA_FILTERS: readonly { id: MediaFilter; label: string }[] = [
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

export type NoteMediaGroup = {
  id: string;
  usage: MediaUsage;
  entries: MediaLibraryEntry[];
};

export type UploadOutcome = {
  stored: number;
  firstError: string | null;
};

export const JOURNAL_GROUP_ID = "journal";

const FALLBACK_RATIO = 4 / 3;
const MIN_RATIO = 0.5;
const MAX_RATIO = 3;

/**
 * @name isDeletableMedia
 * @description Whether a file can be deleted: nothing uses it and its blob is
 * still on disk.
 *
 * @example
 * const unused = entries.filter(isDeletableMedia);
 */
export function isDeletableMedia(entry: MediaLibraryEntry): boolean {
  return isUnusedMedia(entry) && !entry.missingBlob;
}

/**
 * @name filterMedia
 * @description The entries that match a media filter, in their given order.
 *
 * @example
 * const covers = filterMedia(entries, "cover");
 */
export function filterMedia(
  entries: readonly MediaLibraryEntry[],
  filter: MediaFilter,
): readonly MediaLibraryEntry[] {
  if (filter === "all") return entries;
  return entries.filter((entry) => {
    if (filter === "unused") return isUnusedMedia(entry);
    if (filter === "journal") return entry.usages.some((usage) => usage.surface === "journal");
    return entry.usages.some((usage) => usage.placement === filter);
  });
}

/**
 * @name groupMediaByNote
 * @description Groups used entries under the note that shows them, cover first.
 * All journal days share one group, and an entry used by two notes is in both.
 *
 * @example
 * const groups = groupMediaByNote(entries);
 */
export function groupMediaByNote(entries: readonly MediaLibraryEntry[]): NoteMediaGroup[] {
  const groups = new Map<string, NoteMediaGroup>();
  for (const entry of entries) {
    const joined = new Set<string>();
    const usages = entry.usages.toSorted(
      (left, right) => Number(right.placement === "cover") - Number(left.placement === "cover"),
    );
    for (const usage of usages) {
      const id = usage.surface === "journal" ? JOURNAL_GROUP_ID : `note:${usage.noteId}`;
      if (joined.has(id)) continue;
      joined.add(id);
      const group = groups.get(id) ?? { id, usage, entries: [] };
      if (usage.placement === "cover" && usage.surface === "note") group.entries.unshift(entry);
      else group.entries.push(entry);
      groups.set(id, group);
    }
  }
  return [...groups.values()];
}

/**
 * @name mediaRatio
 * @description Width over height for laying out a tile, clamped so a panorama
 * or a tall screenshot cannot take over a row. Files stored without dimensions
 * use the measured ratio, or 4:3 until one is known.
 *
 * @example
 * const ratio = mediaRatio(entry, measured.get(entry.contentHash));
 */
export function mediaRatio(
  entry: Pick<MediaLibraryEntry, "width" | "height">,
  measured?: number,
): number {
  const stored = entry.width && entry.height ? entry.width / entry.height : undefined;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, stored ?? measured ?? FALLBACK_RATIO));
}

/**
 * @name mediaFacts
 * @description One line with a file's format, dimensions when known, size and
 * folder.
 *
 * @example
 * mediaFacts(entry); // "JPEG, 2400 × 1600, 1.2 MB"
 */
export function mediaFacts(entry: MediaLibraryEntry): string {
  const dimensions =
    entry.width !== null && entry.height !== null ? [`${entry.width} × ${entry.height}`] : [];
  return [
    imageFormatLabel(entry.mimeType),
    ...dimensions,
    formatSizeBytes(entry.byteSize),
    ...(entry.folder ? [t("media.inFolder", { folder: entry.folder })] : []),
    ...(entry.missingBlob ? [t("media.fileMissingFact")] : []),
  ].join(", ");
}

/**
 * @name countFiles
 * @description A file count with the right noun.
 *
 * @example
 * countFiles(1); // "1 file"
 */
export function countFiles(count: number): string {
  return t("media.fileCount", { count });
}

/**
 * @name hashRange
 * @description The hashes from one entry to another, both included, in either
 * direction. Only the target when the start is no longer listed.
 *
 * @example
 * setSelected(hashRange(entries, anchor, hash));
 */
export function hashRange(
  entries: readonly MediaLibraryEntry[],
  from: string | null,
  to: string,
): string[] {
  const start = entries.findIndex((entry) => entry.contentHash === from);
  const end = entries.findIndex((entry) => entry.contentHash === to);
  if (start === -1 || end === -1) return [to];
  return entries
    .slice(Math.min(start, end), Math.max(start, end) + 1)
    .map((entry) => entry.contentHash);
}

/**
 * @name partitionUploads
 * @description Counts the writes that succeeded in a batch and keeps the first
 * failure's message.
 *
 * @example
 * const { stored, firstError } = partitionUploads(await Promise.allSettled(writes));
 */
export function partitionUploads<T>(results: readonly PromiseSettledResult<T>[]): UploadOutcome {
  const failure = results.find((result) => result.status === "rejected");
  return {
    stored: results.filter((result) => result.status === "fulfilled").length,
    firstError: failure ? String(failure.reason) : null,
  };
}
