import { showToast } from "@/shared/ui/toast";
import {
  blockEmbedSyntax,
  parseBlockEmbedSyntax,
} from "@skriuw/renderer-core/references/block-anchors";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { NodeSelection, type EditorState, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { topLevelBlockAt } from "../blocks/commands";
import { isAnchorMarker, nodeAnchor } from "../schema/block-anchors";
import { productSchema } from "../schema/product-schema";
import { resolveBlockEmbed } from "./resolve";
import { t } from "@/shared/i18n/translate";

const ANCHOR_LENGTH = 6;
const ANCHOR_LETTERS = "abcdefghijklmnopqrstuvwxyz";
const ANCHOR_CHARACTERS = `${ANCHOR_LETTERS}0123456789`;

let copied: { syntax: string; noteId: string } | null = null;

function newAnchor(): string {
  const random = crypto.getRandomValues(new Uint8Array(ANCHOR_LENGTH));
  return Array.from(random, (value, index) => {
    const alphabet = index === 0 ? ANCHOR_LETTERS : ANCHOR_CHARACTERS;
    return alphabet.charAt(value % alphabet.length);
  }).join("");
}

export type AnchoredChange = {
  anchor: string;
  transaction: Transaction | null;
};

type Textblock = { node: ProseMirrorNode; position: number };

const ITEM_TYPES = new Set(["list_item", "toggle_item"]);

function inlineTarget(state: EditorState, position: number | null): Textblock | null {
  if (position !== null) {
    const node = state.doc.nodeAt(position);
    const takesId = node?.type.name === "paragraph" || node?.type.name === "heading";
    return node && takesId ? { node, position } : null;
  }
  if (state.selection instanceof NodeSelection) return null;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 1; depth -= 1) {
    if (!ITEM_TYPES.has($from.node(depth).type.name)) continue;
    const node = $from.node(depth).firstChild;
    return node ? { node, position: $from.before(depth) + 1 } : null;
  }
  const line = $from.parent;
  const takesId = line.type.name === "paragraph" || line.type.name === "heading";
  return $from.depth === 1 && takesId ? { node: line, position: $from.before(1) } : null;
}

function appendId(state: EditorState, target: Textblock): AnchoredChange {
  const existing = nodeAnchor(target.node);
  if (existing) return { anchor: existing.id, transaction: null };
  let end = target.position + target.node.nodeSize - 1;
  let last = target.node.childCount - 1;
  while (last >= 0 && target.node.child(last).type.name === "hard_break") {
    end -= 1;
    last -= 1;
  }
  const before = last >= 0 ? (target.node.child(last).text ?? "") : "";
  const anchor = newAnchor();
  const separator = /\s$/.test(before) ? "" : " ";
  const text = productSchema.text(`${separator}^${anchor}`);
  const contentEnd = target.position + target.node.nodeSize - 1;
  return { anchor, transaction: state.tr.replaceWith(end, contentEnd, text) };
}

function markAfter(state: EditorState, index: number): AnchoredChange | null {
  const next = state.doc.maybeChild(index + 1);
  const existing = next && isAnchorMarker(next) ? nodeAnchor(next) : null;
  if (existing) return { anchor: existing.id, transaction: null };
  const paragraph = productSchema.nodes.paragraph;
  if (!paragraph) return null;
  let position = 0;
  for (let current = 0; current <= index; current += 1) {
    position += state.doc.child(current).nodeSize;
  }
  const anchor = newAnchor();
  const marker = paragraph.create(null, productSchema.text(`^${anchor}`));
  return { anchor, transaction: state.tr.insert(position, marker) };
}

/**
 * @name anchorBlock
 * @description The id that names the block at `position`, or the block holding
 * the caret when it is null, with the change that adds one when needed. An empty
 * line stands for the block above it. Null when there is nothing to name.
 *
 * @example
 * const change = anchorBlock(view.state, null);
 * if (change?.transaction) view.dispatch(change.transaction);
 */
export function anchorBlock(state: EditorState, position: number | null): AnchoredChange | null {
  const inline = inlineTarget(state, position);
  if (inline && inline.node.content.size > 0 && !isAnchorMarker(inline.node)) {
    return appendId(state, inline);
  }
  const block = topLevelBlockAt(state.doc, position ?? state.selection.from);
  if (!block) return null;
  let index = state.doc.resolve(block.pos).index(0);
  const empty = block.node.type.name === "paragraph" && block.node.content.size === 0;
  if (empty || isAnchorMarker(block.node)) index -= 1;
  if (index < 0) return null;
  const node = state.doc.child(index);
  if (node.type.name !== "paragraph" && node.type.name !== "heading")
    return markAfter(state, index);
  let start = 0;
  for (let current = 0; current < index; current += 1) start += state.doc.child(current).nodeSize;
  return node.content.size > 0 ? appendId(state, { node, position: start }) : null;
}

/**
 * @name copyBlockReference
 * @description Puts `![[Note#^id]]` for a block on the clipboard, giving the
 * block an id first when it has none. An embed copies its own reference.
 *
 * @example
 * copyBlockReference(store, view, noteId, null);
 */
export function copyBlockReference(
  store: RendererStore,
  view: EditorView,
  noteId: string,
  position: number | null,
): void {
  const title = store.getState().nodes.get(noteId)?.title ?? "";
  const selected =
    position === null && view.state.selection instanceof NodeSelection
      ? view.state.selection.node
      : view.state.doc.nodeAt(position ?? view.state.selection.from);
  let syntax: string;
  let sourceId: string | null = noteId;
  if (selected?.type.name === "block_embed") {
    syntax = selected.textContent;
    sourceId = selected.attrs.noteId ?? null;
  } else {
    const change = anchorBlock(view.state, position);
    if (!change) {
      showToast({ message: t("editor.noBlockToReference") });
      return;
    }
    if (change.transaction) view.dispatch(change.transaction);
    syntax = blockEmbedSyntax(title, change.anchor);
  }
  copied = sourceId === null ? null : { syntax, noteId: sourceId };
  navigator.clipboard
    .writeText(syntax)
    .then(() => showToast({ message: t("editor.blockReferenceCopied") }))
    .catch((error) => {
      console.error("copy block reference failed", error);
      showToast({ message: t("editor.blockReferenceFailed") });
    });
}

/**
 * @name pasteBlockReference
 * @description Pastes a lone `![[Note#^id]]` as an embed that remembers which
 * note it points at. False leaves the paste to the other handlers.
 *
 * @example
 * if (pasteBlockReference(store, view, text)) event.preventDefault();
 */
export function pasteBlockReference(store: RendererStore, view: EditorView, text: string): boolean {
  const reference = parseBlockEmbedSyntax(text.trim());
  const embed = productSchema.nodes.block_embed;
  const { $from } = view.state.selection;
  if (!reference || !embed || $from.parent.type.spec.code) return false;
  let noteId = copied?.syntax === text.trim() ? copied.noteId : null;
  if (noteId === null) {
    const resolution = resolveBlockEmbed(store.getState(), { ...reference, noteId: null }, true);
    noteId = resolution.status === "ready" ? resolution.noteId : null;
  }
  const node = embed.create({ ...reference, noteId });
  view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
  return true;
}
