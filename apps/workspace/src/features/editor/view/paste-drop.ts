import { showToast } from "@/shared/ui/toast";
import type { Slice } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { pasteBlockReference } from "../embeds/copy";
import { excalidrawSceneFiles, readExcalidrawImport } from "../excalidraw/files";
import { insertExcalidrawScene } from "../excalidraw/insert";
import { pasteMarkdown } from "../markdown/paste";
import { noteImageIds } from "../media/image-actions";
import {
  collectAttachmentFiles,
  collectImageFiles,
  collectVideoFiles,
  insertAttachments,
  insertImages,
  insertVideos,
} from "../media/image-input";
import { linkPastedText } from "../schema";
import type { EditorSession } from "../session/session";
import { t } from "@/shared/i18n/translate";

function insertDroppedDrawings(
  view: EditorView,
  files: readonly File[],
  position: number | null,
): void {
  Promise.all(files.map((file) => readExcalidrawImport(file)))
    .then((results) => {
      let at = position;
      for (const result of results) {
        if (!result.ok) {
          showToast({ message: t("editor.importDrawingFailed"), description: result.reason });
          continue;
        }
        insertExcalidrawScene(view, result.scene, at);
        at = view.state.selection.to;
      }
    })
    .catch((error: unknown) => console.error("excalidraw drop failed", error));
}

export function createPasteDropHandlers(session: EditorSession) {
  const { store } = session;

  function handlePaste(view: EditorView, event: ClipboardEvent): boolean {
    const noteId = session.activeNoteId;
    const files = collectImageFiles(event.clipboardData);
    if (noteId && files.length > 0) {
      event.preventDefault();
      return insertImages(store, view, noteId, files, null);
    }
    const videos = collectVideoFiles(event.clipboardData);
    if (noteId && videos.length > 0) {
      event.preventDefault();
      return insertVideos(store, view, noteId, videos, null);
    }
    const attachments = collectAttachmentFiles(event.clipboardData);
    if (noteId && attachments.length > 0) {
      event.preventDefault();
      return insertAttachments(store, view, noteId, attachments, null);
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (linkPastedText(view, text)) {
      event.preventDefault();
      return true;
    }
    const html = event.clipboardData?.getData("text/html") ?? "";
    if (!html.includes("data-pm-slice") && pasteBlockReference(store, view, text)) {
      event.preventDefault();
      return true;
    }
    if (pasteMarkdown(view, html, text, noteImageIds(store.getState(), noteId))) {
      event.preventDefault();
      return true;
    }
    return false;
  }

  function handleDrop(view: EditorView, event: DragEvent, _slice: Slice, moved: boolean): boolean {
    if (moved) return false;
    const drawings = excalidrawSceneFiles(event.dataTransfer?.files);
    if (drawings.length > 0 && session.activeNoteId) {
      event.preventDefault();
      const dropAt = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
      insertDroppedDrawings(view, drawings, dropAt);
      return true;
    }
    const noteId = session.activeNoteId;
    const files = collectImageFiles(event.dataTransfer);
    const videos = collectVideoFiles(event.dataTransfer);
    const attachments = collectAttachmentFiles(event.dataTransfer);
    if (!noteId || files.length + videos.length + attachments.length === 0) return false;
    event.preventDefault();
    const drop = view.posAtCoords({ left: event.clientX, top: event.clientY });
    const insertedImages = insertImages(store, view, noteId, files, drop?.pos ?? null);
    const insertedVideos = insertVideos(store, view, noteId, videos, drop?.pos ?? null);
    const insertedAttachments = insertAttachments(
      store,
      view,
      noteId,
      attachments,
      drop?.pos ?? null,
    );
    return insertedImages || insertedVideos || insertedAttachments;
  }

  return { handlePaste, handleDrop };
}
