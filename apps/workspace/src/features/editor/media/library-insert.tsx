import type { MediaBlobPayload } from "@/platform/ports/media";
import { insertMedia } from "../menus/slash-commands";
import type { EditorSession } from "../session/session";
import {
  insertImages,
  insertLibraryMedia,
  insertVideos,
  pickImageFiles,
  pickVideoFiles,
} from "./image-input";
import { type LibraryMediaKind, MediaLibraryPicker } from "./library-picker";

type Props = {
  session: EditorSession;
  kind: LibraryMediaKind;
  onClose: () => void;
};

export function LibraryInsert({ session, kind, onClose }: Props) {
  const { store } = session;

  function select(blob: MediaBlobPayload): void {
    const { view, activeNoteId } = session;
    onClose();
    if (!view || !activeNoteId) return;
    insertLibraryMedia(store, view, activeNoteId, kind, blob);
    view.focus();
  }

  function upload(): void {
    const { view, activeNoteId } = session;
    onClose();
    if (!view || !activeNoteId) return;
    const pickFiles = kind === "image" ? pickImageFiles : pickVideoFiles;
    pickFiles((files) => {
      if (files.length === 0) return;
      if (kind === "image") insertImages(store, view, activeNoteId, files, null);
      else insertVideos(store, view, activeNoteId, files, null);
      view.focus();
    });
  }

  function insertVideoUrl(): void {
    const view = session.view;
    onClose();
    if (!view) return;
    insertMedia("video")(view.state, view.dispatch);
    view.focus();
  }

  return (
    <MediaLibraryPicker
      open
      kind={kind}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      metadata={store.getState().mediaMetadata}
      onSelect={select}
      onUpload={upload}
      onUseUrl={kind === "video" ? insertVideoUrl : undefined}
    />
  );
}
