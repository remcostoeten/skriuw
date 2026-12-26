import { t } from "@/shared/i18n/translate";
import type { SearchHit } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { MAX_AI_ACTION_INPUT_BYTES } from "@/features/ai/actions/catalog";
import { lockedNoteAiRefusal, isWithheldFromAi } from "@/features/ai/locked-note";

export const MAX_CHAT_NOTES = 8;
export const MAX_CHAT_EXCERPT_CHARS = 4_000;
export const MAX_CHAT_TERMS = 8;
export const MAX_CHAT_HISTORY_TURNS = 4;
const MAX_CHAT_HISTORY_ANSWER_CHARS = 2_000;
const HITS_PER_TERM = 50;
const EXCERPT_LEAD_CHARS = 500;

const STOPWORDS: ReadonlySet<string> = new Set(
  (
    "the and for are but not you all any can her was one our out has have had did does with " +
    "from this that these those what when where which who whom why how about into over under " +
    "there their them they then than some such its his she him been were will would could " +
    "should notes note folder tell give say said een het van voor met dat die wat waar hoe " +
    "waarom wie over zijn was niet maar ook nog als bij dan"
  ).split(" "),
);

export type ChatScope =
  | { kind: "note"; noteId: string }
  | { kind: "folder"; folderId: string | null };

export type ChatSource = { noteId: string; title: string };

export type ChatTurn = { question: string; answer: string; sources: readonly ChatSource[] };

export type ChatSearch = (
  query: string,
  limit: number,
  noteIds: readonly string[],
) => Promise<SearchHit[]>;

type ChatMaterial =
  | { ok: true; text: string; sources: readonly ChatSource[] }
  | { ok: false; message: string };

/**
 * @name chatScopeNoteIds
 * @description The live notes a chat may read: the note itself, or every note
 * under the folder. Locked notes are never among them.
 *
 * @example
 * chatScopeNoteIds(state, { kind: "folder", folderId: null });
 */
export function chatScopeNoteIds(state: RendererState, scope: ChatScope): string[] {
  const queue =
    scope.kind === "note"
      ? [scope.noteId]
      : [...(state.childrenByParent.get(scope.folderId) ?? [])];
  const noteIds: string[] = [];
  for (const id of queue) {
    const node = state.nodes.get(id);
    if (node === undefined) continue;
    if (node.kind === "folder") queue.push(...(state.childrenByParent.get(id) ?? []));
    else if (!isWithheldFromAi(state, id)) noteIds.push(id);
  }
  return noteIds;
}

/**
 * @name chatTerms
 * @description The words of a question worth searching for.
 *
 * @example
 * chatTerms("What did we decide about pricing?"); // ["decide", "pricing"]
 */
export function chatTerms(question: string): string[] {
  const words = question.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter((word) => !STOPWORDS.has(word)).slice(0, MAX_CHAT_TERMS);
}

/**
 * @name retrieveChatNotes
 * @description Picks the notes to answer from. Each term is searched on its own
 * in the full-text index, and notes matching more terms come first. With no
 * match, the most recently changed notes are used.
 *
 * @example
 * const noteIds = await retrieveChatNotes(state, scopeIds, question, searchWorkspace);
 */
export async function retrieveChatNotes(
  state: RendererState,
  scopeIds: readonly string[],
  question: string,
  search: ChatSearch,
): Promise<string[]> {
  if (scopeIds.length <= MAX_CHAT_NOTES) return [...scopeIds];
  const results = await Promise.all(
    chatTerms(question).map((term) => search(term, HITS_PER_TERM, scopeIds)),
  );
  const allowed = new Set(scopeIds);
  const ranked = new Map<string, { terms: number; score: number }>();
  for (const hits of results) {
    for (const hit of hits) {
      if (!allowed.has(hit.noteId)) continue;
      const entry = ranked.get(hit.noteId) ?? { terms: 0, score: 0 };
      ranked.set(hit.noteId, { terms: entry.terms + 1, score: entry.score + hit.score });
    }
  }
  if (ranked.size === 0) {
    return [...scopeIds]
      .sort(
        (left, right) =>
          (state.metadata.get(right)?.updatedAt ?? 0) - (state.metadata.get(left)?.updatedAt ?? 0),
      )
      .slice(0, MAX_CHAT_NOTES);
  }
  return [...ranked]
    .sort(([, left], [, right]) => right.terms - left.terms || left.score - right.score)
    .slice(0, MAX_CHAT_NOTES)
    .map(([noteId]) => noteId);
}

function excerpt(body: string, terms: readonly string[]): string {
  if (body.length <= MAX_CHAT_EXCERPT_CHARS) return body;
  const folded = body.toLocaleLowerCase();
  const found = terms.map((term) => folded.indexOf(term)).filter((index) => index >= 0);
  const start = found.length === 0 ? 0 : Math.max(0, Math.min(...found) - EXCERPT_LEAD_CHARS);
  return `${start > 0 ? "…" : ""}${body.slice(start, start + MAX_CHAT_EXCERPT_CHARS)}…`;
}

/**
 * @name chatMaterial
 * @description The note text sent with a question. A single note goes whole or
 * not at all; notes retrieved from a folder go as excerpts around the first
 * match.
 *
 * @example
 * const material = chatMaterial(store.getState(), scope, noteIds, question);
 */
export function chatMaterial(
  state: RendererState,
  scope: ChatScope,
  noteIds: readonly string[],
  question: string,
): ChatMaterial {
  if (scope.kind === "note" && isWithheldFromAi(state, scope.noteId)) {
    return { ok: false, message: lockedNoteAiRefusal() };
  }
  const terms = chatTerms(question);
  const sources: ChatSource[] = [];
  const blocks: string[] = [];
  for (const noteId of noteIds) {
    const node = state.nodes.get(noteId);
    const body = state.documents.get(noteId)?.markdown.trim() ?? "";
    if (node === undefined || body.length === 0 || isWithheldFromAi(state, noteId)) continue;
    const title = node.title.trim() || "Untitled";
    sources.push({ noteId, title });
    blocks.push(`[${title}]\n${scope.kind === "note" ? body : excerpt(body, terms)}`);
  }
  if (sources.length === 0) {
    return { ok: false, message: t("ai.noTextToAnswer") };
  }
  const text = blocks.join("\n\n---\n\n");
  if (new TextEncoder().encode(text).length > MAX_AI_ACTION_INPUT_BYTES) {
    return { ok: false, message: t("ai.tooLargeToChat") };
  }
  return { ok: true, text, sources };
}

/**
 * @name chatPrompt
 * @description The user prompt of one question: the note text, the last turns
 * whose notes are still readable, then the question.
 *
 * @example
 * const userPrompt = chatPrompt(state, material.text, turns, question);
 */
export function chatPrompt(
  state: RendererState,
  material: string,
  turns: readonly ChatTurn[],
  question: string,
): string {
  const earlier = turns
    .filter((turn) => turn.sources.every((source) => !isWithheldFromAi(state, source.noteId)))
    .slice(-MAX_CHAT_HISTORY_TURNS)
    .map(
      (turn) =>
        `Question: ${turn.question}\nAnswer: ${turn.answer.slice(0, MAX_CHAT_HISTORY_ANSWER_CHARS)}`,
    )
    .join("\n\n");
  const history = earlier.length === 0 ? "" : `Earlier in this conversation:\n${earlier}\n\n`;
  return `Notes:\n\n${material}\n\n---\n\n${history}Question: ${question.trim()}`;
}
