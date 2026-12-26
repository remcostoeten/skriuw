import { createBlockEmbedNodeView, openBlockEmbedSource } from "./embeds/node-view";
import type { EditorExtension } from "./extensions";

export const blockEmbedEditorExtension: EditorExtension = {
  nodeViews: (store) => ({ nodeViews: { block_embed: createBlockEmbedNodeView(store) } }),
  activateNode: (store, node) =>
    node.type.name === "block_embed" && openBlockEmbedSource(store, node),
};
