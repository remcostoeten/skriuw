import { showToast } from "@/shared/ui/toast";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { mathMacrosFromSettings } from "@/features/editor/math";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  buildImageExportEntries,
  buildNoteExportEntry,
  buildWorkspaceExportEntries,
  collectImageRefIds,
  referenceSafeMarkdown,
  rewriteExportedImagePaths,
} from "@/features/transfer/export/entries";
import {
  exportMarkdownTree,
  exportStaticSite,
  pickDirectory,
} from "@/features/transfer/files/access";
import { count, publishTransferReport, reportFailure } from "@/features/transfer/dialogs/report";

export async function exportNoteAsMarkdown(store: RendererStore, noteId: string): Promise<void> {
  const state = store.getState();
  const node = state.nodes.get(noteId);
  if (!node) {
    return;
  }
  if ((state.documents.get(noteId)?.sealed ?? null) !== null) {
    showToast({ message: "Unlock the note before exporting it." });
    return;
  }
  try {
    const targetDir = await pickDirectory("Export note as Markdown");
    if (!targetDir) {
      return;
    }
    const record = state.documents.get(noteId);
    const imageIds = collectImageRefIds(record?.documentJson);
    const markdown = referenceSafeMarkdown(
      record?.documentJson,
      record?.markdown ?? "",
      state.nodes,
    );
    const entry = buildNoteExportEntry(
      node.title,
      rewriteExportedImagePaths(markdown, state.images, imageIds),
    );
    const imageEntries = buildImageExportEntries(state.images, imageIds, "", new Set());
    await exportMarkdownTree([entry, ...imageEntries], targetDir);
    publishTransferReport({
      title: "Note exported",
      lines: [
        `Wrote ${entry.relativePath} to ${targetDir}`,
        ...(imageEntries.length > 0
          ? [`Copied ${count(imageEntries.length, "image")} into images/`]
          : []),
      ],
    });
  } catch (error) {
    reportFailure("Note export failed", error);
  }
}

export async function exportWorkspaceAsMarkdown(store: RendererStore): Promise<void> {
  try {
    const targetDir = await pickDirectory("Export workspace as Markdown");
    if (!targetDir) {
      return;
    }
    const entries = buildWorkspaceExportEntries(store.getState());
    await exportMarkdownTree(entries, targetDir);
    const notes = entries.filter((entry) => entry.kind === "note").length;
    const images = entries.filter((entry) => entry.kind === "image").length;
    publishTransferReport({
      title: "Workspace exported",
      lines: [
        `Wrote ${count(notes, "note")} and ${count(entries.length - notes - images, "folder")} to ${targetDir}`,
        ...(images > 0 ? [`Copied ${count(images, "image")}`] : []),
      ],
    });
  } catch (error) {
    reportFailure("Workspace export failed", error);
  }
}

/** Publishing writes a directory, so only the desktop shell offers it, and never for a locked folder. */
export function canPublishFolder(state: RendererState, folderId: string): boolean {
  return (
    !isBrowserRuntime() &&
    state.nodes.get(folderId)?.kind === "folder" &&
    (state.sourceNodes.get(folderId)?.lockedAt ?? null) === null
  );
}

export async function publishFolderAsSite(store: RendererStore, folderId: string): Promise<void> {
  try {
    const targetDir = await pickDirectory("Choose where to create the website folder");
    if (!targetDir) {
      return;
    }
    const [{ buildStaticSite }, { default: katex }] = await Promise.all([
      import("./static-site"),
      import("katex"),
      import("katex/contrib/mhchem"),
    ]);
    const state = store.getState();
    const macros = mathMacrosFromSettings(state.settings);
    const site = buildStaticSite(state, folderId, (tex, displayMode) =>
      katex.renderToString(tex, {
        displayMode,
        output: "mathml",
        throwOnError: false,
        trust: false,
        strict: "ignore",
        maxSize: 20,
        maxExpand: 500,
        macros: { ...macros },
      }),
    );
    if (!site) {
      showToast({ message: "Unlock the folder before publishing it." });
      return;
    }
    const siteDir = await exportStaticSite(site.entries, targetDir, site.folderName);
    publishTransferReport({
      title: "Website created",
      lines: [
        `Wrote ${count(site.noteCount, "note page")} to ${siteDir}`,
        ...(site.lockedCount > 0 ? [`Left out ${count(site.lockedCount, "locked item")}`] : []),
        "Upload the folder to any static host to publish it.",
      ],
    });
  } catch (error) {
    reportFailure("Website export failed", error);
  }
}
