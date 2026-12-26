import { openExternalUrl } from "@/platform/runtime/external-links";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import type { NodeViewConstructor } from "prosemirror-view";
import { createCodeBlockNodeView } from "../code-blocks/nodeview";
import { createDiagramNodeView } from "../diagrams/nodeview";
import { createExcalidrawNodeView } from "../excalidraw/nodeview";
import { providedAssistant, providedNodeViews } from "../extensions";
import { createMathBlockNodeView, createMathInlineNodeView } from "../math/nodeview";
import { workspaceMathRendering } from "../math/workspace-render";
import type { ImageMenuActions } from "../media/image-context-menu";
import { persistMediaFile } from "../media/image-input";
import { createImageNodeViews } from "../media/image-nodeview";
import { createMediaNodeView } from "../media/nodeview";
import type { EditorSession } from "../session/session";

export function createEditorNodeViews(session: EditorSession, image: ImageMenuActions) {
  const { store } = session;
  const provided = providedNodeViews(store);
  // Transcription runs in the desktop shell, so the browser offers no button for it.
  const transcribe = hasTauriRuntime() ? providedAssistant()?.transcribeRecording : undefined;
  const images = createImageNodeViews(store, image.openMenu, {
    rename: image.rename,
    view: image.view,
    info: image.info,
  });
  const nodeViews = {
    ...provided.nodeViews,
    ...images.nodeViews,
    code_block: (node, view, getPos) => createCodeBlockNodeView(node, view, getPos),
    math_block: (node, view, getPos) =>
      createMathBlockNodeView(node, view, getPos, workspaceMathRendering(store)),
    math_inline: (node, view, getPos) =>
      createMathInlineNodeView(node, view, getPos, workspaceMathRendering(store)),
    diagram: createDiagramNodeView,
    excalidraw: createExcalidrawNodeView(store),
    media: (node, view, getPos) =>
      createMediaNodeView(
        store,
        node,
        view,
        getPos,
        (src) => {
          openExternalUrl(src).catch((error) => {
            console.error("open external url rejected", error);
          });
        },
        (file, assignedId) => {
          const noteId = session.activeNoteId;
          if (noteId) {
            persistMediaFile(store, noteId, assignedId, file);
          }
        },
        transcribe && ((recording) => transcribe(view, recording)),
      ),
  } satisfies Record<string, NodeViewConstructor>;
  return {
    nodeViews,
    destroy: () => {
      provided.destroy();
      images.destroy();
    },
  };
}
