import { t } from "@/shared/i18n/translate";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { parseStoredDocument } from "@/features/editor/schema";
import { saveBinaryFile, saveTextFile } from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";
import { publishTransferReport, reportFailure } from "../dialogs/report";
import { sanitizeFileName } from "../export/entries";
import { documentBlocks, type ExportBlock } from "./blocks";
import { buildDocx } from "./docx";
import { htmlDocument } from "./html";
import { printBlocks } from "./print";
import { exportResources, rasterizeAsset } from "./resources";

export type ExportFormat = "pdf" | "html" | "docx";

/**
 * @name writeExport
 * @description Writes exported blocks in one format: a saved file for HTML and
 * DOCX, the system print dialog for PDF.
 *
 * @example
 * await writeExport("Trip notes", blocks, "docx");
 */
export async function writeExport(
  title: string,
  blocks: readonly ExportBlock[],
  format: ExportFormat,
): Promise<void> {
  if (format === "pdf") {
    await printBlocks(title, blocks);
    return;
  }
  const fileName = `${sanitizeFileName(title)}.${format}`;
  const saved =
    format === "html"
      ? await saveTextFile(
          t("transfer.exportAsHtml"),
          fileName,
          "html",
          htmlDocument(title, blocks),
        )
      : await saveBinaryFile(
          t("transfer.exportAsWord"),
          fileName,
          "docx",
          await buildDocx(blocks, rasterizeAsset),
        );
  if (saved !== null) {
    publishTransferReport({
      title: t("transfer.exported"),
      lines: [t("transfer.wrote", { path: saved })],
    });
  }
}

/**
 * @name exportNoteDocument
 * @description Exports one note with its math, diagrams, drawings and images.
 * A locked note is refused.
 *
 * @example
 * await exportNoteDocument(store, noteId, "pdf");
 */
export async function exportNoteDocument(
  store: RendererStore,
  noteId: string,
  format: ExportFormat,
): Promise<void> {
  const state = store.getState();
  const node = state.nodes.get(noteId);
  const record = state.documents.get(noteId);
  if (!node || !record) return;
  if ((record.sealed ?? null) !== null) {
    showToast({ message: t("transfer.unlockBeforeExport") });
    return;
  }
  try {
    const title = node.title || "Untitled";
    const resources = exportResources(store);
    const coverId = state.sourceNodes.get(noteId)?.coverImageId;
    const cover = coverId ? await resources.image(coverId) : null;
    const body = await documentBlocks(parseStoredDocument(record.documentJson), resources);
    const first = body[0];
    const titled =
      first?.kind === "heading" && first.level === 1 ? body : [titleBlock(title), ...body];
    const blocks: ExportBlock[] =
      cover === null ? titled : [{ kind: "figure", asset: cover, alt: "Cover" }, ...titled];
    await writeExport(title, blocks, format);
  } catch (error) {
    reportFailure(t("transfer.exportFailed"), error);
  }
}

/**
 * @name titleBlock
 * @description A plain heading for a title that is not part of a document.
 *
 * @example
 * const blocks = [titleBlock("2026"), ...entries];
 */
export function titleBlock(text: string, level = 1): ExportBlock {
  return {
    kind: "heading",
    level,
    align: "left",
    inlines: [
      {
        kind: "text",
        text,
        style: {
          bold: false,
          italic: false,
          code: false,
          strike: false,
          underline: false,
          highlight: null,
          link: null,
        },
      },
    ],
  };
}
