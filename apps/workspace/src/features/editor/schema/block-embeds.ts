import { blockEmbedSyntax } from "@skriuw/renderer-core/references/block-anchors";
import type { NodeSpec } from "prosemirror-model";

export const blockEmbedSpec: NodeSpec = {
  group: "block",
  atom: true,
  isolating: true,
  draggable: true,
  selectable: true,
  attrs: {
    target: { default: "" },
    anchor: { default: "" },
    noteId: { default: null },
  },
  leafText: (node) => blockEmbedSyntax(String(node.attrs.target), String(node.attrs.anchor)),
  toDOM: (node) => [
    "div",
    {
      "data-block-embed": String(node.attrs.anchor),
      "data-embed-target": String(node.attrs.target),
      "data-embed-note": node.attrs.noteId ? String(node.attrs.noteId) : null,
    },
    blockEmbedSyntax(String(node.attrs.target), String(node.attrs.anchor)),
  ],
  parseDOM: [
    {
      tag: "div[data-block-embed]",
      priority: 60,
      getAttrs: (dom) => {
        const anchor = dom.getAttribute("data-block-embed");
        const target = dom.getAttribute("data-embed-target");
        return anchor && target
          ? { anchor, target, noteId: dom.getAttribute("data-embed-note") }
          : false;
      },
    },
  ],
};
