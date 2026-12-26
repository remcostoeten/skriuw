import { embedTargetName } from "@skriuw/renderer-core/references/block-anchors";
import type { NodeRecord, RendererState } from "@skriuw/renderer-core/store/types";
import { type AnchoredBlock, anchoredBlock } from "./anchored-block";

export type EmbedReference = {
  target: string;
  anchor: string;
  noteId: string | null;
};

export type EmbedResolution =
  | ({ status: "ready"; noteId: string; title: string } & AnchoredBlock)
  | { status: "locked" | "trashed" | "missing-block"; noteId: string; title: string }
  | { status: "missing-note" | "pending" };

const titleIndexes = new WeakMap<ReadonlyMap<string, NodeRecord>, Map<string, string[]>>();

function titleKey(title: string): string {
  return embedTargetName(title).toLocaleLowerCase();
}

function titleIndex(nodes: ReadonlyMap<string, NodeRecord>): Map<string, string[]> {
  let index = titleIndexes.get(nodes);
  if (index) return index;
  index = new Map();
  for (const node of nodes.values()) {
    if (node.kind !== "note") continue;
    const key = titleKey(node.title);
    const ids = index.get(key);
    if (ids) ids.push(node.id);
    else index.set(key, [node.id]);
  }
  titleIndexes.set(nodes, index);
  return index;
}

function insideFolders(state: RendererState, noteId: string, folders: readonly string[]): boolean {
  let parentId: string | null = state.nodes.get(noteId)?.parentId ?? null;
  for (let index = folders.length - 1; index >= 0; index -= 1) {
    const parent: NodeRecord | undefined =
      parentId === null ? undefined : state.nodes.get(parentId);
    if (!parent || titleKey(parent.title) !== titleKey(folders[index] ?? "")) return false;
    parentId = parent.parentId;
  }
  return true;
}

function notesNamed(state: RendererState, target: string): readonly string[] {
  const index = titleIndex(state.nodes);
  const name = target.replace(/\.md$/i, "");
  const exact = index.get(titleKey(name));
  if (exact) return exact;
  const folders = name.split("/");
  const title = folders.pop() ?? "";
  if (folders.length === 0) return [];
  return (index.get(titleKey(title)) ?? []).filter((id) => insideFolders(state, id, folders));
}

/**
 * @name isWithheld
 * @description Whether a note's content may not be shown outside the note: it
 * or a folder above it is locked (ADR-0044), even while the session holds the
 * key.
 *
 * @example
 * if (isWithheld(store.getState(), noteId)) return lockedNotice();
 */
export function isWithheld(state: RendererState, noteId: string): boolean {
  if ((state.documents.get(noteId)?.sealed ?? null) !== null) return true;
  let id: string | null = noteId;
  for (let depth = 0; id !== null && depth < 64; depth += 1) {
    const node = state.sourceNodes.get(id);
    if ((node?.lockedAt ?? null) !== null) return true;
    id = node?.parentId ?? null;
  }
  return false;
}

function titled(
  state: RendererState,
  reference: EmbedReference,
  status: "locked" | "trashed" | "missing-block",
  noteId: string,
): EmbedResolution {
  return { status, noteId, title: state.sourceNodes.get(noteId)?.title ?? reference.target };
}

/**
 * @name resolveBlockEmbed
 * @description What an embed shows. The remembered note wins, so a rename keeps
 * the embed; otherwise the title is looked up. With `scan` off the answer is
 * "pending" rather than reading a document for the first time.
 *
 * @example
 * resolveBlockEmbed(store.getState(), { target: "Roadmap", anchor: "a1b2c3", noteId: null }, true);
 */
export function resolveBlockEmbed(
  state: RendererState,
  reference: EmbedReference,
  scan: boolean,
): EmbedResolution {
  const remembered = reference.noteId;
  const live = remembered !== null && state.nodes.get(remembered)?.kind === "note";
  const named = notesNamed(state, reference.target);
  const candidates = live ? [remembered, ...named.filter((id) => id !== remembered)] : named;
  let locked: string | null = null;
  let readable: string | null = null;
  for (const noteId of candidates) {
    if (isWithheld(state, noteId)) {
      locked ??= noteId;
      if (noteId === remembered) break;
      continue;
    }
    const record = state.documents.get(noteId);
    if (!record) continue;
    readable ??= noteId;
    const found = anchoredBlock(record.documentJson, reference.anchor, scan);
    if (found === undefined) return { status: "pending" };
    if (found) {
      return { status: "ready", noteId, title: state.nodes.get(noteId)?.title ?? "", ...found };
    }
  }
  if (locked !== null) return titled(state, reference, "locked", locked);
  if (remembered !== null && !live && state.sourceNodes.has(remembered)) {
    return titled(state, reference, "trashed", remembered);
  }
  return readable === null
    ? { status: "missing-note" }
    : titled(state, reference, "missing-block", readable);
}
