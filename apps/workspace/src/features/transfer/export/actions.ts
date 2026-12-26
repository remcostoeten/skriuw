import { t } from "@/shared/i18n/translate";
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
import { publishTransferReport, reportFailure } from "@/features/transfer/dialogs/report";

export async function exportNoteAsMarkdown(store: RendererStore, noteId: string): Promise<void> {
  const state = store.getState();
  const node = state.nodes.get(noteId);
  if (!node) {
    return;
  }
  if ((state.documents.get(noteId)?.sealed ?? null) !== null) {
    showToast({ message: t("transfer.unlockBeforeExport") });
    return;
  }
  try {
    const targetDir = await pickDirectory(t("transfer.exportNoteAsMarkdown"));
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
      title: t("transfer.noteExported"),
      lines: [
        t("transfer.wroteTo", { file: entry.relativePath, folder: targetDir }),
        ...(imageEntries.length > 0
          ? [t("transfer.copiedImagesInto", { count: imageEntries.length })]
          : []),
      ],
    });
  } catch (error) {
    reportFailure(t("transfer.noteExportFailed"), error);
  }
}

export async function exportWorkspaceAsMarkdown(store: RendererStore): Promise<void> {
  try {
    const targetDir = await pickDirectory(t("transfer.exportWorkspaceAsMarkdown"));
    if (!targetDir) {
      return;
    }
    const entries = buildWorkspaceExportEntries(store.getState());
    await exportMarkdownTree(entries, targetDir);
    const notes = entries.filter((entry) => entry.kind === "note").length;
    const images = entries.filter((entry) => entry.kind === "image").length;
    publishTransferReport({
      title: t("transfer.workspaceExported"),
      lines: [
        t("transfer.wroteNotesAndFolders", {
          notes: t("transfer.noteCount", { count: notes }),
          folders: t("transfer.folderCount", { count: entries.length - notes - images }),
          folder: targetDir,
        }),
        ...(images > 0 ? [t("transfer.copiedImages", { count: images })] : []),
      ],
    });
  } catch (error) {
    reportFailure(t("transfer.workspaceExportFailed"), error);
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
    const targetDir = await pickDirectory(t("transfer.chooseWebsiteFolder"));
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
      showToast({ message: t("transfer.unlockBeforePublish") });
      return;
    }
    const siteDir = await exportStaticSite(site.entries, targetDir, site.folderName);
    publishTransferReport({
      title: t("transfer.websiteCreated"),
      lines: [
        t("transfer.wroteNotePages", { count: site.noteCount, folder: siteDir }),
        ...(site.lockedCount > 0 ? [t("transfer.leftOutLocked", { count: site.lockedCount })] : []),
        t("transfer.uploadFolder"),
      ],
    });
  } catch (error) {
    reportFailure(t("transfer.websiteExportFailed"), error);
  }
}
