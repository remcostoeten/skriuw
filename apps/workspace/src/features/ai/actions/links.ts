import { t } from "@/shared/i18n/translate";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { productSchema } from "@/features/editor/schema";
import { isWithheldFromAi } from "@/features/ai/locked-note";

export const MAX_LINK_CANDIDATES = 200;
export const MAX_LINK_CANDIDATE_BYTES = 12 * 1024;
export const MAX_LINK_SUGGESTIONS = 8;

const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/;
const WIKI_BRACKETS = /^\[\[(.*)\]\]$/;

export type LinkCandidate = { noteId: string; title: string };

type AiLinkParse = { ok: true; links: readonly LinkCandidate[] } | { ok: false; message: string };

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function fold(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function inJournal(state: RendererState, noteId: string): boolean {
  let id: string | null = noteId;
  while (id !== null) {
    if (id === JOURNAL_ROOT_ID) return true;
    id = state.nodes.get(id)?.parentId ?? null;
  }
  return false;
}

function mentions(title: string, noteText: string): number {
  return fold(title)
    .split(" ")
    .filter((word) => word.length >= 4 && noteText.includes(word)).length;
}

/**
 * @name linkCandidates
 * @description The notes whose titles are offered to the model: live, unlocked,
 * outside the journal and not linked yet. Titles whose words appear in the note
 * come first, then recently changed notes, up to the count and byte bounds.
 *
 * @example
 * const candidates = linkCandidates(store.getState(), noteId, noteMarkdown);
 */
export function linkCandidates(
  state: RendererState,
  noteId: string,
  noteText: string,
): LinkCandidate[] {
  const text = noteText.toLocaleLowerCase();
  const seen = new Set<string>();
  const ranked = [...state.nodes.values()]
    .filter((node) => node.kind === "note" && node.id !== noteId)
    .map((node) => ({
      noteId: node.id,
      title: node.title.replace(/\s+/g, " ").trim(),
      updatedAt: state.metadata.get(node.id)?.updatedAt ?? 0,
    }))
    .filter(
      (note) =>
        note.title.length > 0 &&
        note.title !== "Untitled" &&
        !text.includes(`[[${note.title.toLocaleLowerCase()}]]`) &&
        !isWithheldFromAi(state, note.noteId) &&
        !inJournal(state, note.noteId),
    )
    .map((note) => ({ ...note, score: mentions(note.title, text) }))
    .sort((left, right) => right.score - left.score || right.updatedAt - left.updatedAt);
  const candidates: LinkCandidate[] = [];
  let bytes = 0;
  for (const note of ranked) {
    if (candidates.length >= MAX_LINK_CANDIDATES) break;
    if (seen.has(fold(note.title))) continue;
    bytes += byteLength(note.title) + 3;
    if (bytes > MAX_LINK_CANDIDATE_BYTES) break;
    seen.add(fold(note.title));
    candidates.push({ noteId: note.noteId, title: note.title });
  }
  return candidates;
}

/**
 * @name linkContext
 * @description What follows the note in the request. The preview and the
 * payload both use it, so they cannot drift apart.
 *
 * @example
 * const context = linkContext(candidates);
 */
export function linkContext(candidates: readonly LinkCandidate[]): string {
  return `\n\n---\n\nNotes you may link:\n${candidates.map((note) => `- ${note.title}`).join("\n")}`;
}

/**
 * @name parseLinkPlan
 * @description Reads the reply as titles of candidate notes. A title that was
 * not offered is dropped, so a link can never point at an invented note.
 *
 * @example
 * const plan = parseLinkPlan(run.preview, candidates);
 */
export function parseLinkPlan(output: string, candidates: readonly LinkCandidate[]): AiLinkParse {
  const byTitle = new Map(candidates.map((note) => [fold(note.title), note]));
  const links = new Map<string, LinkCandidate>();
  for (const line of output.split("\n")) {
    const trimmed = line.replace(BULLET, "").trim();
    const note = byTitle.get(fold(WIKI_BRACKETS.exec(trimmed)?.[1] ?? trimmed));
    if (note !== undefined) links.set(note.noteId, note);
  }
  if (links.size === 0) {
    return { ok: false, message: t("ai.noLinkableNote") };
  }
  return { ok: true, links: [...links.values()].slice(0, MAX_LINK_SUGGESTIONS) };
}

/**
 * @name appendLinkPlanTransaction
 * @description Appends the accepted links as ordinary note mentions in a
 * trailing paragraph.
 *
 * @example
 * editor.dispatch(appendLinkPlanTransaction(editor.state, chosen));
 */
export function appendLinkPlanTransaction(
  state: EditorState,
  links: readonly LinkCandidate[],
): Transaction {
  const content: ProseMirrorNode[] = [];
  for (const [index, note] of links.entries()) {
    if (index > 0) content.push(productSchema.text(" "));
    content.push(
      productSchema.node("mention_ref", { kind: "note", id: note.noteId, label: note.title }),
    );
  }
  const at = state.doc.content.size;
  return state.tr.insert(at, productSchema.node("paragraph", null, content)).scrollIntoView();
}
