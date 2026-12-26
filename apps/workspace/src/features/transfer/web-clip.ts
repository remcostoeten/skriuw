import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { productSchema, serializeProductMarkdown } from "@/features/editor/schema";
import { remoteImportImages } from "@/features/settings/settings-model";
import { sanitizeFileName } from "@/features/transfer/export/entries";
import { downloadRemoteMedia } from "@/features/transfer/files/access";
import { distinctDownloadableImages } from "@/features/transfer/import/execution/images";
import {
  planImportBundle,
  type ImportBundlePlan,
  type ImportTagTarget,
} from "@/features/transfer/import/planning/bundle";
import { replaceLocalImages } from "@/features/transfer/import/planning/images";
import { commitOperations } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";

const MAX_URL_BYTES = 2_000;
const MAX_IMAGES = 40;
// The desktop endpoint gives up after 60 seconds, so slow pictures stay as links.
const IMAGE_DEADLINE_MS = 30_000;

/** A validated page from the browser extension. */
export type WebClip = {
  title: string;
  url: URL;
  markdown: string;
  tags: string[];
};

export type WebClipResult = {
  noteId: string;
  title: string;
  storedImages: number;
  linkedImages: number;
};

/** A property value is bounded, so an oversized address loses its query and fragment. */
function propertyUrl(url: URL): string {
  return new TextEncoder().encode(url.href).length <= MAX_URL_BYTES
    ? url.href
    : `${url.origin}${url.pathname}`.slice(0, MAX_URL_BYTES / 4);
}

/**
 * @name planWebClip
 * @description Plans the note a clip becomes: its title as the first heading,
 * the page address as its Source property and the tags as tag chips.
 *
 * @example
 * const plan = planWebClip(clip, Date.now(), () => crypto.randomUUID(), []);
 */
export function planWebClip(
  clip: WebClip,
  at: number,
  makeId: () => string,
  existingTags: readonly ImportTagTarget[],
): ImportBundlePlan {
  const opening = /^#\s+(.+)/.exec(clip.markdown)?.[1]?.trim();
  return planImportBundle(
    {
      sourceId: "web-clipper",
      sourceLabel: "Web clipper",
      directories: [],
      notes: [
        {
          relativePath: `${sanitizeFileName(clip.title)}.md`,
          title: clip.title,
          markdown: opening === clip.title ? clip.markdown : `# ${clip.title}\n\n${clip.markdown}`,
          tags: clip.tags,
          properties: [{ name: "Source", value: { type: "url", value: propertyUrl(clip.url) } }],
        },
      ],
      warnings: [],
    },
    at,
    makeId,
    [],
    existingTags,
  );
}

async function storePictures(
  plan: ImportBundlePlan,
  sources: readonly string[],
  at: number,
): Promise<{ operations: WorkspaceOperation[]; stored: number }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), IMAGE_DEADLINE_MS);
  });
  const downloads = await Promise.all(
    sources.slice(0, MAX_IMAGES).map(async (source) => {
      const stored = await Promise.race([downloadRemoteMedia(source).catch(() => null), deadline]);
      return { source, stored };
    }),
  );
  clearTimeout(timer);
  const operations: WorkspaceOperation[] = [];
  let stored = 0;
  for (const operation of plan.contentOperations) {
    if (operation.type !== "save_document") continue;
    const imageIdBySource = new Map<string, string>();
    for (const download of downloads) {
      if (!download.stored) continue;
      const imageId = crypto.randomUUID();
      imageIdBySource.set(download.source, imageId);
      operations.push({
        type: "attach_image",
        image: {
          id: imageId,
          noteId: operation.noteId,
          contentHash: download.stored.contentHash,
          mimeType: download.stored.mimeType,
          byteSize: download.stored.byteSize,
          width: null,
          height: null,
          createdAt: at,
        },
      });
      stored += 1;
    }
    if (imageIdBySource.size > 0) {
      operation.documentJson = replaceLocalImages(operation.documentJson, imageIdBySource);
      operation.markdown = serializeProductMarkdown(
        productSchema.nodeFromJSON(operation.documentJson),
      );
    }
  }
  return { operations, stored };
}

/**
 * @name createWebClip
 * @description Files a page sent by the browser extension as a note at the
 * workspace root. Its pictures are downloaded into the workspace unless
 * remote images are set to stay blocked.
 *
 * @example
 * const result = await createWebClip(store, clip);
 */
export async function createWebClip(store: RendererStore, clip: WebClip): Promise<WebClipResult> {
  await flushPendingWork();
  const at = Date.now();
  const tags = [...store.getState().tags.values()].map((tag) => ({ id: tag.id, name: tag.name }));
  const plan = planWebClip(clip, at, () => crypto.randomUUID(), tags);
  const sources = distinctDownloadableImages(plan);
  const pictures =
    remoteImportImages(store.getState().settings) === "block"
      ? { operations: [], stored: 0 }
      : await storePictures(plan, sources, at);
  await commitOperations(store, [
    ...plan.operations,
    ...plan.sourcePropertyOperations,
    ...pictures.operations,
    ...plan.contentOperations,
  ]);
  return {
    noteId: plan.notes[0]?.id ?? "",
    title: clip.title,
    storedImages: pictures.stored,
    linkedImages: sources.length - pictures.stored,
  };
}
