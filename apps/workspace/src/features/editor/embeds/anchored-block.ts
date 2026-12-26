import { trailingBlockAnchor } from "@skriuw/renderer-core/references/block-anchors";
import { decodeStoredDocument } from "@skriuw/renderer-core/store/stored-document";
import type { DocumentRecord } from "@skriuw/renderer-core/store/types";
import type { Attrs } from "prosemirror-model";

export type BlockJson = {
  type?: string;
  text?: string;
  attrs?: Attrs | undefined;
  marks?: readonly { type?: string }[];
  content?: readonly BlockJson[];
};

const ANCHORED_TEXTBLOCKS = new Set(["paragraph", "heading"]);
const LIST_ITEMS = new Set(["list_item", "check_item", "toggle_item"]);

function anchorOf(node: BlockJson): string | null {
  if (!ANCHORED_TEXTBLOCKS.has(node.type ?? "")) return null;
  const last = node.content?.at(-1);
  if (last?.type !== "text" || last.marks?.some((mark) => mark.type === "code")) return null;
  return trailingBlockAnchor(last.text ?? "")?.id ?? null;
}

function isMarker(node: BlockJson, anchor: string): boolean {
  const only = node.content?.length === 1 ? node.content[0] : undefined;
  return node.type === "paragraph" && only?.text?.trim() === `^${anchor}`;
}

function withoutAnchor(node: BlockJson): BlockJson {
  const content = node.content ?? [];
  const last = content.at(-1);
  const anchor = last?.text ? trailingBlockAnchor(last.text) : null;
  if (!last?.text || !anchor) return node;
  const text = last.text.slice(0, anchor.index);
  const head = content.slice(0, -1);
  return { ...node, content: text ? [...head, { ...last, text }] : head };
}

function listOfOne(list: BlockJson, item: BlockJson, index: number): BlockJson {
  const [first, ...rest] = item.content ?? [];
  const attrs =
    list.type === "ordered_list"
      ? { ...list.attrs, order: Number(list.attrs?.order ?? 1) + index }
      : list.attrs;
  return {
    ...list,
    attrs,
    content: [{ ...item, content: first ? [withoutAnchor(first), ...rest] : rest }],
  };
}

function search(parent: BlockJson, anchor: string): BlockJson | null {
  const children = parent.content ?? [];
  for (const [index, child] of children.entries()) {
    if (anchorOf(child) === anchor) {
      if (!isMarker(child, anchor)) return withoutAnchor(child);
      return children[index - 1] ?? null;
    }
    const first = child.content?.[0];
    if (LIST_ITEMS.has(child.type ?? "") && first && anchorOf(first) === anchor) {
      if (!isMarker(first, anchor)) return listOfOne(parent, child, index);
    }
    const nested = search(child, anchor);
    if (nested) return nested;
  }
  return null;
}

export type AnchoredBlock = {
  block: BlockJson;
  fingerprint: string;
};

const cache = new WeakMap<object, Map<string, AnchoredBlock | null>>();

/**
 * @name anchoredBlock
 * @description Finds the block named `^anchor` in a stored document. Answers are
 * memoised per document object. With `scan` off it returns undefined instead of
 * reading a document it has not read yet.
 *
 * @example
 * const found = anchoredBlock(record.documentJson, "a1b2c3", true);
 */
export function anchoredBlock(
  documentJson: DocumentRecord["documentJson"],
  anchor: string,
  scan: boolean,
): AnchoredBlock | null | undefined {
  if (!(documentJson instanceof Object)) return null;
  const known = cache.get(documentJson)?.get(anchor);
  if (known !== undefined) return known;
  if (!scan) return undefined;
  const block = search(Object(decodeStoredDocument(documentJson)), anchor);
  const found = block ? { block, fingerprint: JSON.stringify(block) } : null;
  const entries = cache.get(documentJson) ?? new Map<string, AnchoredBlock | null>();
  cache.set(documentJson, entries.set(anchor, found));
  return found;
}
