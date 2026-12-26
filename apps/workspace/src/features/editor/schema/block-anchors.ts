import {
  type BlockAnchor,
  trailingBlockAnchor,
} from "@skriuw/renderer-core/references/block-anchors";
import type { Node as ProseMirrorNode } from "prosemirror-model";

/**
 * @name nodeAnchor
 * @description The block id that ends a textblock, with `index` counted in its
 * last text node. Code never carries one.
 *
 * @example
 * nodeAnchor(view.state.selection.$from.parent)?.id;
 */
export function nodeAnchor(node: ProseMirrorNode): BlockAnchor | null {
  if (!node.isTextblock || node.type.spec.code) return null;
  const last = node.lastChild;
  if (!last?.isText || !last.text || last.marks.some((mark) => mark.type.name === "code")) {
    return null;
  }
  const anchor = trailingBlockAnchor(last.text);
  if (!anchor) return null;
  const glued = anchor.index === 0 && last.text.startsWith("^") && node.childCount > 1;
  const previous = glued ? node.child(node.childCount - 2) : null;
  return previous?.isText && !/\s$/.test(previous.text ?? "") ? null : anchor;
}

/**
 * @name isAnchorMarker
 * @description Whether a paragraph holds only a block id, which then names the
 * block before it.
 *
 * @example
 * if (isAnchorMarker(node)) target = previous;
 */
export function isAnchorMarker(node: ProseMirrorNode): boolean {
  const anchor = nodeAnchor(node);
  return anchor !== null && node.textContent.trim() === `^${anchor.id}`;
}
