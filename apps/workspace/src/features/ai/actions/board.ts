import { t } from "@/shared/i18n/translate";
import type { EditorState, Transaction } from "prosemirror-state";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import { foldOptionLabel } from "@skriuw/renderer-core/database/columns";
import { declaredColumn, planDatabase } from "@skriuw/renderer-core/database/create";
import { resolveFolderPath } from "@skriuw/renderer-core/database/embed";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import type { PropertyIdFactory } from "@skriuw/renderer-core/properties/types";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { productSchema } from "@/features/editor/schema";
import { titledNoteDocument } from "@/features/notes/operations";
import { isReplyObject, parseReplyJson, replyLine } from "@/features/ai/reply-json";
import { TITLE_MAX_LENGTH } from "@/features/notes/title";

export const MAX_BOARD_REPLY_BYTES = 32 * 1024;
export const MAX_BOARD_LANES = 8;
export const MAX_BOARD_CARDS = 50;
export const MAX_BOARD_NAME_LENGTH = 80;
export const MAX_BOARD_LANE_BYTES = 64;
export const BOARD_LANE_COLUMN = "Status";

export type AiBoardCard = { key: string; title: string; lane: string };

export type AiBoardPlan = {
  name: string;
  lanes: readonly string[];
  cards: readonly AiBoardCard[];
};

type AiBoardParse = { ok: true; plan: AiBoardPlan } | { ok: false; message: string };

export type BoardDestination = { parentId: string | null; title: string; path: string };

export type AiBoardWrite =
  | {
      status: "ready";
      folderId: string;
      title: string;
      path: string;
      operations: WorkspaceOperation[];
    }
  | { status: "refused"; message: string };

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function refusedParse(message: string): AiBoardParse {
  return { ok: false, message };
}

/**
 * @name parseBoardPlan
 * @description Reads a board reply. Anything malformed or over a bound is
 * refused whole, so a board is never created from a partly understood answer.
 *
 * @example
 * const parsed = parseBoardPlan(run.preview);
 */
export function parseBoardPlan(output: string): AiBoardParse {
  if (byteLength(output) > MAX_BOARD_REPLY_BYTES) {
    return refusedParse(t("ai.boardTooLarge"));
  }
  const reply = parseReplyJson(output);
  if (!isReplyObject(reply) || !Array.isArray(reply.lanes) || !Array.isArray(reply.cards)) {
    return refusedParse(t("ai.boardUnusable"));
  }
  const name = replyLine(reply.name).replaceAll("/", "-");
  if (name.length === 0 || name.length > MAX_BOARD_NAME_LENGTH)
    return refusedParse(t("ai.boardUnusable"));
  if (reply.lanes.length === 0 || reply.cards.length === 0)
    return refusedParse(t("ai.boardUnusable"));
  if (reply.lanes.length > MAX_BOARD_LANES || reply.cards.length > MAX_BOARD_CARDS) {
    return refusedParse(
      t("ai.boardOverLimit", {
        lanes: reply.lanes.length,
        cards: reply.cards.length,
        maxLanes: MAX_BOARD_LANES,
        maxCards: MAX_BOARD_CARDS,
      }),
    );
  }
  const lanes = new Map<string, string>();
  for (const entry of reply.lanes) {
    const lane = replyLine(entry);
    if (lane.length === 0 || byteLength(lane) > MAX_BOARD_LANE_BYTES)
      return refusedParse(t("ai.boardUnusable"));
    if (lanes.has(foldOptionLabel(lane))) return refusedParse(t("ai.boardUnusable"));
    lanes.set(foldOptionLabel(lane), lane);
  }
  const cards: AiBoardCard[] = [];
  for (const [index, entry] of reply.cards.entries()) {
    if (!isReplyObject(entry)) return refusedParse(t("ai.boardUnusable"));
    const title = replyLine(entry.title);
    const lane = lanes.get(foldOptionLabel(replyLine(entry.lane)));
    if (title.length === 0 || title.length > TITLE_MAX_LENGTH || lane === undefined) {
      return refusedParse(t("ai.boardUnusable"));
    }
    cards.push({ key: String(index), title, lane });
  }
  return { ok: true, plan: { name, lanes: [...lanes.values()], cards } };
}

function folderTitles(state: RendererState, folderId: string | null): string[] {
  const titles: string[] = [];
  let id = folderId;
  while (id !== null) {
    const node = state.nodes.get(id);
    if (node === undefined) return [];
    titles.unshift(node.title.trim());
    id = node.parentId;
  }
  return titles;
}

function insideJournal(state: RendererState, folderId: string | null): boolean {
  let id = folderId;
  while (id !== null) {
    if (id === JOURNAL_ROOT_ID) return true;
    id = state.nodes.get(id)?.parentId ?? null;
  }
  return false;
}

/**
 * @name boardDestination
 * @description Where a new board folder goes: beside the note, or at the root
 * when the note's folder cannot be named by a path. The title is made unique
 * among its siblings so the embed's path leads to the new folder.
 *
 * @example
 * boardDestination(state, noteId, "Launch");
 */
export function boardDestination(
  state: RendererState,
  noteId: string,
  name: string,
): BoardDestination {
  const beside = state.nodes.get(noteId)?.parentId ?? null;
  const titles = folderTitles(state, beside);
  const addressable =
    beside !== null &&
    !insideJournal(state, beside) &&
    titles.length > 0 &&
    titles.every((title) => title.length > 0 && !title.includes("/")) &&
    resolveFolderPath(state, titles.join("/")) === beside;
  const parentId = addressable ? beside : null;
  const taken = new Set(
    (state.childrenByParent.get(parentId) ?? []).flatMap((id) => {
      const node = state.nodes.get(id);
      return node?.kind === "folder" ? [node.title.trim().toLocaleLowerCase()] : [];
    }),
  );
  let title = name;
  for (let suffix = 2; taken.has(title.toLocaleLowerCase()); suffix += 1) {
    title = `${name} ${suffix}`;
  }
  return { parentId, title, path: addressable ? [...titles, title].join("/") : title };
}

/**
 * @name planBoard
 * @description The batch that creates the accepted board: a folder shown as a
 * board grouped by lane, with one note per kept card.
 *
 * @example
 * const write = planBoard(state, plan, excluded, noteId, Date.now(), () => crypto.randomUUID());
 */
export function planBoard(
  state: RendererState,
  plan: AiBoardPlan,
  excluded: ReadonlySet<string>,
  noteId: string,
  at: number,
  createId: () => string,
): AiBoardWrite {
  const cards = plan.cards.filter((card) => !excluded.has(card.key));
  if (cards.length === 0) return { status: "refused", message: t("ai.chooseCard") };
  const destination = boardDestination(state, noteId, plan.name);
  const lanes = declaredColumn(BOARD_LANE_COLUMN, "select", plan.lanes);
  const folderId = createId();
  const propertyId: PropertyIdFactory = (kind) => `${kind}_${createId()}`;
  const write = planDatabase(
    state,
    {
      folderId,
      title: destination.title,
      placement: { parentId: destination.parentId, position: { type: "last" } },
      columns: [lanes],
      layout: "board",
      groupBy: lanes.key,
      rows: cards.map((card) => ({
        noteId: createId(),
        title: card.title,
        document: titledNoteDocument(card.title),
        cells: [{ column: lanes, input: { kind: "labels", labels: [card.lane] } }],
      })),
      at,
    },
    propertyId,
  );
  if (write.status === "refused") return write;
  return {
    status: "ready",
    folderId,
    title: destination.title,
    path: destination.path,
    operations: write.operations,
  };
}

/**
 * @name appendBoardTransaction
 * @description Appends the board block, reusing a trailing empty line so none
 * is left behind.
 *
 * @example
 * editor.dispatch(appendBoardTransaction(editor.state, "Projects/Launch"));
 */
export function appendBoardTransaction(state: EditorState, path: string): Transaction {
  const board = productSchema.node("database_view", { folder: path });
  const last = state.doc.lastChild;
  const emptyTail = last !== null && last.type.name === "paragraph" && last.content.size === 0;
  const at = state.doc.content.size - (emptyTail ? last.nodeSize : 0);
  const content = emptyTail ? [board] : [board, productSchema.node("paragraph")];
  return state.tr.insert(at, content).scrollIntoView();
}

/**
 * @name removeBoardTransaction
 * @description Takes the board block for `path` out again, or null when it is
 * already gone.
 *
 * @example
 * const transaction = removeBoardTransaction(editor.state, "Projects/Launch");
 */
export function removeBoardTransaction(state: EditorState, path: string): Transaction | null {
  const found: { from: number; to: number }[] = [];
  state.doc.descendants((node, position) => {
    if (node.type.name === "database_view" && node.attrs.folder === path) {
      found.push({ from: position, to: position + node.nodeSize });
    }
    return found.length === 0;
  });
  const [range] = found;
  return range === undefined ? null : state.tr.delete(range.from, range.to);
}
