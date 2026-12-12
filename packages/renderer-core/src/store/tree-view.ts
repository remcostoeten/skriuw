import type { WorkspaceOperation, WorkspaceSettings } from "../contracts/workspace";
import {
  DATABASE_VIEWS_KEY,
  databaseViewOperation,
  defaultDatabaseView,
  readDatabaseView,
  readSpaceMarkers,
} from "../database/config";
import { JOURNAL_ROOT_ID } from "../journal/constants";
import { flattenVisible } from "./tree";
import type { NodeRecord, RendererState } from "./types";

/** How the workspace sidebar narrows the tree; session state, never synced. */
export type TreeView = {
  /** The space shown alone, or null for every note. */
  spaceId: string | null;
  inboxOpen: boolean;
  /** Long folders shown in full, and notes shown past a long folder's cap. */
  shownIds: ReadonlySet<string>;
};

export const INITIAL_TREE_VIEW: TreeView = {
  spaceId: null,
  inboxOpen: true,
  shownIds: new Set(),
};

export const INBOX_ROW_ID = "@inbox";
export const LONG_FOLDER_CAP = 12;

const MORE_ROW_PREFIX = "@more:";
const LONG_FOLDER_NOTES = LONG_FOLDER_CAP + 8;

type SpaceState = Pick<RendererState, "nodes" | "settings">;
type TreeState = SpaceState & Pick<RendererState, "childrenByParent" | "expandedIds" | "treeView">;

let cachedSpaces: { nodes: RendererState["nodes"]; stored: unknown; ids: readonly string[] } = {
  nodes: new Map(),
  stored: undefined,
  ids: [],
};

/**
 * @name spaceIds
 * @description Folders marked as a space, oldest marker first. Trashed and
 * missing folders are left out. Recomputed only when the tree or the stored
 * markers change.
 * @example
 * const ids = spaceIds(store.getState());
 */
export function spaceIds(state: SpaceState): readonly string[] {
  const stored = state.settings[DATABASE_VIEWS_KEY];
  if (cachedSpaces.nodes === state.nodes && cachedSpaces.stored === stored) {
    return cachedSpaces.ids;
  }
  const ids = readSpaceMarkers(stored)
    .filter((marker) => state.nodes.get(marker.folderId)?.kind === "folder")
    .map((marker) => marker.folderId);
  cachedSpaces = { nodes: state.nodes, stored, ids };
  return ids;
}

/**
 * @name activeSpaceId
 * @description The space the tree shows, or null when it shows every note. A
 * space that was trashed or turned back into a folder counts as every note.
 * @example
 * const parentId = activeSpaceId(store.getState());
 */
export function activeSpaceId(state: SpaceState & Pick<RendererState, "treeView">): string | null {
  const id = state.treeView?.spaceId ?? null;
  return id !== null && spaceIds(state).includes(id) ? id : null;
}

/**
 * @name nearestSpaceId
 * @description The space a node belongs to: the node itself or its closest
 * marked ancestor. Null when it sits outside every space.
 * @example
 * nearestSpaceId(state, noteId) === activeSpaceId(state);
 */
export function nearestSpaceId(state: SpaceState, id: string): string | null {
  const spaces = spaceIds(state);
  let current = spaces.length === 0 ? undefined : state.nodes.get(id);
  while (current) {
    if (spaces.includes(current.id)) return current.id;
    current = current.parentId === null ? undefined : state.nodes.get(current.parentId);
  }
  return null;
}

/**
 * @name spaceOperation
 * @description Marks a folder as a space, or clears the marker when `at` is
 * null. The marker travels in the folder's synced view, so the folder itself
 * never moves.
 * @example
 * commitOperations(store, [spaceOperation(state.settings, folderId, Date.now())]);
 */
export function spaceOperation(
  settings: WorkspaceSettings,
  folderId: string,
  at: number | null,
  updatedAt: number,
): WorkspaceOperation {
  const stored = readDatabaseView(settings[DATABASE_VIEWS_KEY], folderId).view;
  if (at !== null) {
    return databaseViewOperation(settings, folderId, { ...stored, space: at, updatedAt });
  }
  const { space: _marker, ...view } = stored;
  const untouched = { ...defaultDatabaseView(folderId), updatedAt: view.updatedAt };
  const operation = databaseViewOperation(settings, folderId, { ...view, updatedAt });
  return JSON.stringify(view) === JSON.stringify(untouched)
    ? { type: "set_database_view", folderId, view: null }
    : operation;
}

export function moreRowId(folderId: string): string {
  return `${MORE_ROW_PREFIX}${folderId}`;
}

/** The folder a "more" row belongs to, or null for any other row. */
export function moreRowFolderId(id: string): string | null {
  return id.startsWith(MORE_ROW_PREFIX) ? id.slice(MORE_ROW_PREFIX.length) : null;
}

/** Rows drawn by the sidebar that stand for no node: the inbox and "more". */
export function isVirtualRow(id: string): boolean {
  return id === INBOX_ROW_ID || id.startsWith(MORE_ROW_PREFIX);
}

/** Whether a folder holds enough notes to be capped. */
function isLong(notes: readonly string[]): boolean {
  return notes.length > LONG_FOLDER_NOTES;
}

function childNotes(state: TreeState, folderId: string): string[] {
  return (state.childrenByParent.get(folderId) ?? []).filter(
    (id) => state.nodes.get(id)?.kind === "note",
  );
}

/** Notes a long folder hides behind its "more" row. */
export function hiddenNoteCount(state: TreeState, folderId: string): number {
  const shownIds = state.treeView?.shownIds;
  const notes = childNotes(state, folderId);
  if (shownIds === undefined || !isLong(notes) || shownIds.has(folderId)) return 0;
  return notes.slice(LONG_FOLDER_CAP).filter((id) => !shownIds.has(id)).length;
}

/**
 * @name visibleRows
 * @description Every row of the tree, top to bottom. Without a tree view this
 * is the plain tree. With one it shows the open space only, gathers notes
 * without a folder under an inbox row once the workspace has spaces, and caps
 * long folders.
 * @example
 * const visibleIds = visibleRows({ ...state, expandedIds });
 */
export function visibleRows(state: TreeState): string[] {
  const { nodes, childrenByParent, expandedIds, treeView } = state;
  if (treeView === null) return flattenVisible(nodes, childrenByParent, expandedIds);
  const { inboxOpen, shownIds } = treeView;
  const spaces = new Set(spaceIds(state));
  const spaceId = activeSpaceId(state);
  const rows: string[] = [];

  function childrenOf(parentId: string | null): string[] {
    return (childrenByParent.get(parentId) ?? []).filter(
      (id) => id !== JOURNAL_ROOT_ID && !(spaceId !== null && spaces.has(id)),
    );
  }

  function isNote(id: string): boolean {
    return nodes.get(id)?.kind === "note";
  }

  const stack: string[] = [];
  function push(ids: readonly string[]): void {
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const id = ids[index];
      if (id !== undefined) stack.push(id);
    }
  }

  const roots = childrenOf(spaceId);
  const loose = spaces.size > 0 ? roots.filter(isNote) : [];
  if (loose.length > 0 && loose.length < roots.length) {
    rows.push(INBOX_ROW_ID);
    if (inboxOpen) rows.push(...loose);
    push(roots.filter((id) => !isNote(id)));
  } else {
    push(roots);
  }

  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined) break;
    rows.push(id);
    if (nodes.get(id)?.kind !== "folder" || !expandedIds.has(id)) continue;
    const children = childrenOf(id);
    const notes = children.filter(isNote);
    if (!isLong(notes)) {
      push(children);
      continue;
    }
    const capped = new Set(
      shownIds.has(id) ? [] : notes.slice(LONG_FOLDER_CAP).filter((note) => !shownIds.has(note)),
    );
    push([...children.filter((child) => !capped.has(child)), moreRowId(id)]);
  }
  return rows;
}

/**
 * @name rowDepth
 * @description One-based indent level of a row as the sidebar shows it: counted
 * from the open space, with inbox notes one level under the inbox.
 * @example
 * const indent = rowDepth(state, id) * step;
 */
export function rowDepth(
  state: SpaceState & Pick<RendererState, "treeView" | "visibleIds">,
  id: string,
): number {
  if (id === INBOX_ROW_ID) return 1;
  const folderId = moreRowFolderId(id);
  if (folderId !== null) return rowDepth(state, folderId) + 1;
  const node = state.nodes.get(id);
  if (!node) return 1;
  const spaceId = activeSpaceId(state);
  const base = spaceId === null ? 0 : (state.nodes.get(spaceId)?.depth ?? 0);
  const inInbox =
    node.kind === "note" && node.parentId === spaceId && state.visibleIds[0] === INBOX_ROW_ID;
  return Math.max(1, node.depth - base) + (inInbox ? 1 : 0);
}

let cachedOrder: {
  noteIds: readonly string[];
  spaces: readonly string[];
  spaceId: string;
  ids: readonly string[];
} | null = null;

/**
 * @name spaceNoteIds
 * @description Note ids in tree order, limited to the open space. Recomputed
 * only when the tree, the spaces or the open space change.
 * @example
 * const next = spaceNoteIds(state)[index + 1];
 */
export function spaceNoteIds(
  state: SpaceState & Pick<RendererState, "noteIds" | "treeView">,
): readonly string[] {
  const spaceId = activeSpaceId(state);
  if (spaceId === null) return state.noteIds;
  const spaces = spaceIds(state);
  if (
    cachedOrder?.noteIds === state.noteIds &&
    cachedOrder.spaces === spaces &&
    cachedOrder.spaceId === spaceId
  ) {
    return cachedOrder.ids;
  }
  const ids = state.noteIds.filter((id) => nearestSpaceId(state, id) === spaceId);
  cachedOrder = { noteIds: state.noteIds, spaces, spaceId, ids };
  return ids;
}

/** The same state with another tree view and its rows. Another space starts without a selection. */
export function withTreeView(state: RendererState, change: Partial<TreeView>): RendererState {
  const treeView = { ...(state.treeView ?? INITIAL_TREE_VIEW), ...change };
  const next = { ...state, treeView, visibleIds: visibleRows({ ...state, treeView }) };
  return treeView.spaceId === (state.treeView?.spaceId ?? null)
    ? next
    : { ...next, selectedNodeIds: new Set(), selectionAnchorId: null };
}

/**
 * @name withNodeRevealed
 * @description Opens whatever hides a node's row: another space, the inbox, its
 * folders, or a long folder's cap.
 * @example
 * store.update((state) => withNodeRevealed(state, noteId));
 */
export function withNodeRevealed(state: RendererState, id: string): RendererState {
  const node = state.nodes.get(id);
  if (!node) return state;
  const expandedIds = new Set(state.expandedIds);
  let parent: NodeRecord | undefined = parentOf(state, node);
  while (parent) {
    expandedIds.add(parent.id);
    parent = parentOf(state, parent);
  }
  if (state.treeView === null) {
    return { ...state, expandedIds, visibleIds: visibleRows({ ...state, expandedIds }) };
  }
  const { spaceId } = state.treeView;
  const home = spaceId === null ? null : nearestSpaceId(state, id);
  const opened = withTreeView(
    { ...state, expandedIds },
    { spaceId: home, inboxOpen: state.treeView.inboxOpen || isLoose(node, home) },
  );
  return opened.visibleIds.includes(id) || node.kind !== "note"
    ? opened
    : withTreeView(opened, { shownIds: new Set(opened.treeView?.shownIds).add(id) });
}

function parentOf(state: SpaceState, node: NodeRecord): NodeRecord | undefined {
  return node.parentId === null ? undefined : state.nodes.get(node.parentId);
}

function isLoose(node: NodeRecord, spaceId: string | null): boolean {
  return node.kind === "note" && node.parentId === spaceId;
}

/**
 * @name withActiveNoteSpace
 * @description Moves an open space along to the space of the note that just
 * became active, so the sidebar never hides the note on screen. Journal
 * entries have no row and leave the space alone.
 * @example
 * const next = withActiveNoteSpace(updated);
 */
export function withActiveNoteSpace(state: RendererState): RendererState {
  const spaceId = activeSpaceId(state);
  const node = state.activeNoteId === null ? undefined : state.nodes.get(state.activeNoteId);
  if (spaceId === null || !node || node.parentId === JOURNAL_ROOT_ID) return state;
  const home = nearestSpaceId(state, node.id);
  return home === spaceId ? state : withNodeRevealed(state, node.id);
}
