import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { aiEditorExtension } from "@/features/ai/editor-extension";
import { installEventMentions } from "@/features/calendar/event-mentions";
import { createDatabaseNodeView } from "@/features/database/embed";
import { blockEmbedEditorExtension } from "@/features/editor/block-embed-extension";
import { provideEditorExtension, type EditorExtension } from "@/features/editor/extensions";
import { mediaEditorExtension } from "@/features/media/image-dialogs";
import { referenceEditorExtension } from "@/features/references/editor";

const databaseEditorExtension: EditorExtension = {
  nodeViews: (store) => ({ nodeViews: { database_view: createDatabaseNodeView(store) } }),
};

export function installEditorExtensions(store: RendererStore): void {
  installEventMentions(store);
  provideEditorExtension(databaseEditorExtension);
  provideEditorExtension(blockEmbedEditorExtension);
  provideEditorExtension(referenceEditorExtension);
  provideEditorExtension(mediaEditorExtension);
  provideEditorExtension(aiEditorExtension);
}
