import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { changedRanges } from "../changed-ranges";
import { nodeAnchor } from "./block-anchors";

const blockAnchorKey = new PluginKey<DecorationSet>("skriuw-block-anchors");

function anchorDecoration(node: ProseMirrorNode, position: number): Decoration | null {
  const anchor = nodeAnchor(node);
  if (!anchor) return null;
  const end = position + node.nodeSize - 1;
  const from = end - ((node.lastChild?.text?.length ?? 0) - anchor.index);
  return Decoration.inline(from, end, { class: "block-anchor" });
}

function anchorDecorations(doc: ProseMirrorNode, from: number, to: number): Decoration[] {
  const found: Decoration[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isTextblock) return true;
    const decoration = anchorDecoration(node, position);
    if (decoration) found.push(decoration);
    return false;
  });
  return found;
}

/**
 * @name createBlockAnchorPlugin
 * @description Mutes the `^id` that names a block. Only the blocks a change
 * touched are read again, so typing never walks the whole note.
 *
 * @example
 * new EditorState({ schema, plugins: [createBlockAnchorPlugin()] });
 */
export function createBlockAnchorPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: blockAnchorKey,
    state: {
      init: (_config, state) =>
        DecorationSet.create(state.doc, anchorDecorations(state.doc, 0, state.doc.content.size)),
      apply(transaction, previous) {
        if (!transaction.docChanged) return previous;
        const doc = transaction.doc;
        let next = previous.map(transaction.mapping, doc);
        for (const { from, to } of changedRanges(transaction)) {
          doc.nodesBetween(from, to, (node, position) => {
            if (!node.isTextblock) return true;
            next = next.remove(next.find(position + 1, position + node.nodeSize - 1));
            const decoration = anchorDecoration(node, position);
            if (decoration) next = next.add(doc, [decoration]);
            return false;
          });
        }
        return next;
      },
    },
    props: {
      decorations: (state) => blockAnchorKey.getState(state),
    },
  });
}
