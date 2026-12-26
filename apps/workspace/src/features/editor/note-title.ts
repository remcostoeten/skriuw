import { stripBlockAnchor } from "@skriuw/renderer-core/references/block-anchors";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { boundTitle } from "@/features/notes/title";

export function deriveTitle(document: ProseMirrorNode): string {
  const first = document.firstChild;
  const text = first?.type.name === "block_embed" ? "" : (first?.textContent ?? "");
  return boundTitle(stripBlockAnchor(text));
}
