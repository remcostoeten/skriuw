import { Fragment, Slice, type Node as ProseMirrorNode } from "prosemirror-model";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { selectJournalDays } from "@skriuw/renderer-core/journal/days";
import { journalEntryMood } from "@skriuw/renderer-core/journal/entries";
import { journalMoodOperations } from "@skriuw/renderer-core/journal/operations";
import type {
  DocumentRecord,
  RendererState,
  RendererStore,
} from "@skriuw/renderer-core/store/types";
import { countWords, productSchema, serializeProductMarkdown } from "@/features/editor/schema";
import { documentSaveOperations, withFreshPastedTaskIdentities } from "@/features/editor/tasks";
import { isNodeLocked, isNoteSealed } from "@/features/lock/lock";
import { commitOperations, isRevisionConflict } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";
import { isReadableDocument, parseStoredDocument } from "@/features/editor/schema/stored-document";

export type MergeRefusal = "locked" | "ink" | "changed" | "unreadable";

export type DayMerge = {
  primaryId: string;
  extraId: string;
  revision: number;
  before: DocumentRecord;
  addedMood: boolean;
  addedTaskIds: readonly string[];
};

export type MergeResult = { ok: true; merge: DayMerge } | { ok: false; refusal: MergeRefusal };

type DayPair = { primaryId: string; extraId: string };

/**
 * @name mergeRefusal
 * @description Why an extra page cannot be merged into the main page of its
 * day, or null when it can.
 *
 * @example
 * mergeRefusal(state, { primaryId, extraId }); // "ink"
 */
export function mergeRefusal(
  state: RendererState,
  { primaryId, extraId }: DayPair,
): MergeRefusal | null {
  const ids = [primaryId, extraId];
  if (ids.some((id) => isNoteSealed(state, id) || isNodeLocked(state, id))) return "locked";
  const extra = state.documents.get(extraId);
  const primary = state.documents.get(primaryId);
  if (!extra || !primary) return "changed";
  if (!isReadableDocument(primary.documentJson) || !isReadableDocument(extra.documentJson)) {
    return "unreadable";
  }
  return parseStoredDocument(extra.documentJson).attrs.drawing === null ? null : "ink";
}

function withoutAnnotations(fragment: Fragment): Fragment {
  const annotation = productSchema.marks.annotation;
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node) => {
    const marks = node.marks.filter((mark) => mark.type !== annotation);
    nodes.push((node.isText ? node : node.copy(withoutAnnotations(node.content))).mark(marks));
  });
  return Fragment.fromArray(nodes);
}

/**
 * @name mergedDayDocument
 * @description The blocks of the main page followed by the blocks of the extra
 * page. Threads and tasks belong to one note, so the extra's annotation marks
 * are removed and its task lines get new identities.
 *
 * @example
 * const document = mergedDayDocument(primary, extra);
 */
export function mergedDayDocument(
  primary: ProseMirrorNode,
  extra: ProseMirrorNode,
): ProseMirrorNode {
  const last = primary.lastChild;
  const trailing = last?.type.name === "paragraph" && last.content.size === 0 ? last.nodeSize : 0;
  const added = withFreshPastedTaskIdentities(new Slice(withoutAnnotations(extra.content), 0, 0));
  return primary.copy(
    primary.content.cut(0, primary.content.size - trailing).append(added.content),
  );
}

/**
 * @name mergeDayOperations
 * @description The batch that writes the merged page, carries the mood over
 * when only the extra has one, and moves the extra to the trash.
 *
 * @example
 * mergeDayOperations(state, { primaryId, extraId }, Date.now());
 */
export function mergeDayOperations(
  state: RendererState,
  { primaryId, extraId }: DayPair,
  at: number,
): WorkspaceOperation[] {
  const primary = state.documents.get(primaryId);
  const extra = state.documents.get(extraId);
  if (!primary || !extra) return [];
  const document = mergedDayDocument(
    parseStoredDocument(primary.documentJson),
    parseStoredDocument(extra.documentJson),
  );
  const operations = documentSaveOperations(
    document,
    primaryId,
    {
      documentJson: document.toJSON(),
      markdown: serializeProductMarkdown(document),
      wordCount: countWords(document),
      expectedRevision: primary.revision,
    },
    state.tasks,
    at,
  );
  const mood = journalEntryMood(state, extraId);
  if (mood !== null && journalEntryMood(state, primaryId) === null) {
    operations.push(...journalMoodOperations(state, { noteId: primaryId, mood, at }));
  }
  operations.push({ type: "trash_subtree", rootId: extraId, at });
  return operations;
}

function addedTaskIds(operations: readonly WorkspaceOperation[]): string[] {
  return operations.flatMap((operation) =>
    operation.type === "promote_checklist_task" || operation.type === "create_task"
      ? [operation.task.id]
      : [],
  );
}

async function tryMerge(store: RendererStore, pair: DayPair): Promise<MergeResult> {
  await flushPendingWork();
  const state = store.getState();
  const refusal = mergeRefusal(state, pair);
  const before = state.documents.get(pair.primaryId);
  if (refusal !== null || !before) return { ok: false, refusal: refusal ?? "changed" };
  const operations = mergeDayOperations(state, pair, Date.now());
  await commitOperations(store, operations);
  const revision = store.getState().documents.get(pair.primaryId)?.revision ?? before.revision;
  return {
    ok: true,
    merge: {
      ...pair,
      revision,
      before,
      addedMood: operations.some((operation) => operation.type === "set_note_property"),
      addedTaskIds: addedTaskIds(operations),
    },
  };
}

/**
 * @name mergeJournalDay
 * @description Merges one extra page into the main page of its day. A save
 * conflict is retried once, then refused, and a page that stopped being an
 * extra of that day is refused.
 *
 * @example
 * const result = await mergeJournalDay(store, dateKey, extraId);
 */
export async function mergeJournalDay(
  store: RendererStore,
  dateKey: DateKey,
  extraId: string,
): Promise<MergeResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const day = selectJournalDays(store.getState()).get(dateKey);
    if (!day?.extraIds.includes(extraId)) return { ok: false, refusal: "changed" };
    try {
      return await tryMerge(store, { primaryId: day.primaryId, extraId });
    } catch (error) {
      if (!isRevisionConflict(error)) throw error;
    }
  }
  return { ok: false, refusal: "changed" };
}

/**
 * @name undoDayMerge
 * @description Puts the main page back as it was and restores the extra, in
 * one batch. Returns false without writing when the day changed since.
 *
 * @example
 * if (!(await undoDayMerge(store, merge))) showToast({ message: "The day changed since." });
 */
export async function undoDayMerge(store: RendererStore, merge: DayMerge): Promise<boolean> {
  await flushPendingWork();
  const state = store.getState();
  const current = state.documents.get(merge.primaryId);
  const extra = state.sourceNodes.get(merge.extraId);
  if (current?.revision !== merge.revision || !extra) return false;
  const at = Date.now();
  const { documentJson, markdown, wordCount } = merge.before;
  const operations: WorkspaceOperation[] = [
    {
      type: "save_document",
      noteId: merge.primaryId,
      documentJson,
      markdown,
      wordCount,
      expectedRevision: current.revision,
      at,
    },
    {
      type: "restore_subtree",
      rootId: merge.extraId,
      placement: { parentId: extra.parentId, position: { type: "last" } },
      at,
    },
    ...merge.addedTaskIds
      .filter((id) => state.tasks.has(id))
      .map((id): WorkspaceOperation => ({ type: "delete_task", id, document: null, at })),
  ];
  if (merge.addedMood) {
    operations.push(...journalMoodOperations(state, { noteId: merge.primaryId, mood: null, at }));
  }
  try {
    await commitOperations(store, operations);
    return true;
  } catch (error) {
    if (isRevisionConflict(error)) return false;
    throw error;
  }
}
