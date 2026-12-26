import { t } from "@/shared/i18n/translate";
import type { WorkspaceImage } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { journalEntryDateKey } from "@skriuw/renderer-core/journal/days";
import { openJournalDay } from "@/features/journal/navigation";
import {
  projectMediaLibrary,
  type MediaLibraryEntry,
  type MediaUsage,
} from "@/features/media/media-library-model";
import { activateNote } from "@/features/notes/navigation";

/**
 * The library view of one stored file, built from workspace references alone
 * so an editor surface can show usages without listing blobs on disk.
 */
export function mediaEntryForContentHash(
  state: Pick<RendererState, "images" | "nodes" | "documents" | "mediaMetadata">,
  contentHash: string,
): MediaLibraryEntry | null {
  const images = new Map<string, WorkspaceImage>();
  for (const [id, image] of state.images) {
    if (image.contentHash === contentHash) images.set(id, image);
  }
  const entries = projectMediaLibrary(
    [],
    images,
    state.nodes,
    state.documents,
    state.mediaMetadata,
  );
  return entries[0] ?? null;
}

/** Short label for where a usage sits, e.g. `Journal cover ×2`. */
export function mediaUsageDetail(usage: MediaUsage): string {
  const surface = usage.surface === "journal" ? t("settingsMedia.journalPrefix") : "";
  const placement = t(
    usage.placement === "cover" ? "media.placementCover" : "media.placementInline",
  );
  const count = usage.count > 1 ? ` ×${usage.count}` : "";
  return `${surface}${placement}${count}`;
}

/** Navigates to the note or journal day that references a file. */
export function openMediaUsage(store: RendererStore, usage: MediaUsage): void {
  if (usage.surface === "journal") {
    const dateKey = journalEntryDateKey(store.getState(), usage.noteId);
    if (dateKey !== null) openJournalDay(dateKey);
    return;
  }
  activateNote(store, usage.noteId);
}
