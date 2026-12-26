import type { HistoryHeader, WorkspaceNode } from "../contracts/workspace";
import { JOURNAL_ROOT_ID } from "../journal/constants";
import { replaceCalendarReferences } from "../references/calendar-references";
import type { ReferenceProjection } from "../references/projection";
import { opensNotesInTabs } from "../settings/open-notes-in-tabs";
import { syncPanes } from "./panes";
import { buildNodeIndex, orderAvailableNodes } from "./tree";
import { isVirtualRow, visibleRows } from "./tree-view";
import type { DocumentRecord, NoteMetadata, RendererState } from "./types";

export function strictEqual<T>(left: T, right: T): boolean {
  return Object.is(left, right);
}

/**
 * Whether two node records place and label a node identically. Timestamps and
 * icons are deliberately excluded: they never move a row, so a change to them
 * alone must not rebuild the tree index.
 */
export function nodePlacementEqual(left: WorkspaceNode, right: WorkspaceNode): boolean {
  return (
    left.id === right.id &&
    left.kind === right.kind &&
    left.parentId === right.parentId &&
    left.rank === right.rank &&
    left.title === right.title &&
    left.deletedAt === right.deletedAt &&
    left.pinnedAt === right.pinnedAt &&
    (left.lockedAt ?? null) === (right.lockedAt ?? null) &&
    (left.coverImageId ?? null) === (right.coverImageId ?? null) &&
    (left.coverGradient ?? null) === (right.coverGradient ?? null) &&
    (left.coverFullWidth ?? false) === (right.coverFullWidth ?? false) &&
    (left.coverPositionX ?? 50) === (right.coverPositionX ?? 50) &&
    (left.coverPositionY ?? 50) === (right.coverPositionY ?? 50) &&
    (left.coverZoom ?? 1) === (right.coverZoom ?? 1)
  );
}

export function nodeRecordEqual(left: WorkspaceNode, right: WorkspaceNode): boolean {
  return (
    nodePlacementEqual(left, right) &&
    left.icon === right.icon &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  );
}

export function nodeListPlacementEqual(
  current: ReadonlyMap<string, WorkspaceNode>,
  fresh: ReadonlyMap<string, WorkspaceNode>,
): boolean {
  if (current.size !== fresh.size) return false;
  for (const [id, node] of fresh) {
    const existing = current.get(id);
    if (!existing || !nodePlacementEqual(existing, node)) return false;
  }
  return true;
}

/**
 * Reuses node objects whose every field is unchanged so row subscribers keep
 * their identity; returns the current map itself when nothing differs.
 */
export function mergeNodeRecords(
  current: ReadonlyMap<string, WorkspaceNode>,
  fresh: ReadonlyMap<string, WorkspaceNode>,
): ReadonlyMap<string, WorkspaceNode> {
  let changed = current.size !== fresh.size;
  const merged = new Map<string, WorkspaceNode>();
  for (const [id, node] of fresh) {
    const existing = current.get(id);
    if (existing && nodeRecordEqual(existing, node)) {
      merged.set(id, existing);
    } else {
      merged.set(id, node);
      changed = true;
    }
  }
  return changed ? merged : current;
}

export function metadataFor(
  node: WorkspaceNode,
  document: DocumentRecord | undefined,
  previous: NoteMetadata | undefined,
): NoteMetadata {
  const wordCount = document?.wordCount ?? 0;
  if (
    previous &&
    previous.title === node.title &&
    previous.wordCount === wordCount &&
    previous.updatedAt === node.updatedAt
  ) {
    return previous;
  }
  return { title: node.title, wordCount, updatedAt: node.updatedAt };
}

export function compareHistoryHeaders(left: HistoryHeader, right: HistoryHeader): number {
  if (left.createdAt !== right.createdAt) {
    return right.createdAt - left.createdAt;
  }
  if (left.versionId === right.versionId) {
    return 0;
  }
  return left.versionId < right.versionId ? -1 : 1;
}

export function derive(
  base: Omit<
    RendererState,
    "nodes" | "childrenByParent" | "nodeOrder" | "noteIds" | "visibleIds" | "metadata"
  >,
): RendererState {
  const ordered = orderAvailableNodes([...base.sourceNodes.values()]);
  const index = buildNodeIndex(ordered);
  const metadata = new Map<string, NoteMetadata>();
  const noteIds: string[] = [];
  for (const node of ordered) {
    if (node.kind !== "note") {
      continue;
    }
    // Journal entries keep metadata (titles, saves, editor state) but stay
    // out of the note navigation order, mirroring their hidden tree rows.
    if (node.parentId !== JOURNAL_ROOT_ID) {
      noteIds.push(node.id);
    }
    metadata.set(node.id, {
      title: node.title,
      wordCount: base.documents.get(node.id)?.wordCount ?? 0,
      updatedAt: node.updatedAt,
    });
  }
  const activeNoteId =
    base.activeNoteId !== null && metadata.has(base.activeNoteId) ? base.activeNoteId : null;
  const focusedNodeId =
    base.focusedNodeId !== null &&
    (index.nodes.has(base.focusedNodeId) || isVirtualRow(base.focusedNodeId))
      ? base.focusedNodeId
      : activeNoteId;
  const editingNodeId =
    base.editingNodeId !== null && index.nodes.has(base.editingNodeId) ? base.editingNodeId : null;
  const selectedNodeIds = new Set([...base.selectedNodeIds].filter((id) => index.nodes.has(id)));
  const selectionAnchorId =
    base.selectionAnchorId !== null && index.nodes.has(base.selectionAnchorId)
      ? base.selectionAnchorId
      : null;
  const panes = syncPanes(
    base.panes,
    activeNoteId,
    base.sourceNodes,
    opensNotesInTabs(base.settings),
  );
  return {
    ...base,
    ...index,
    panes,
    noteIds,
    visibleIds: visibleRows({ ...base, ...index }),
    activeNoteId,
    focusedNodeId,
    selectedNodeIds,
    selectionAnchorId,
    editingNodeId,
    metadata,
  };
}

export function calendarReferencesAfter(
  current: RendererState,
  noteId: string,
  documentJson: unknown,
): Pick<RendererState, "calendarReferences"> | null {
  const calendarReferences = replaceCalendarReferences(
    current.calendarReferences,
    noteId,
    documentJson,
  );
  return calendarReferences === null ? null : { calendarReferences };
}

export function referenceState(current: RendererState): ReferenceProjection {
  return {
    outgoingReferences: current.outgoingReferences,
    incomingReferences: current.incomingReferences,
  };
}
