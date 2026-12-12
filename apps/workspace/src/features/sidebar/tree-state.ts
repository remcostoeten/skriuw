import { focusedPaneNoteId } from "@/features/notes/navigation";
import { visibleRows, withNodeRevealed } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";

/**
 * Expands the ancestors of `id` and focuses its row, so a node reached from
 * outside the sidebar becomes visible in the tree.
 */
export function revealNodeInTree(store: RendererStore, id: string): boolean {
  if (!store.getState().nodes.has(id)) {
    return false;
  }
  store.update((current) => ({ ...withNodeRevealed(current, id), focusedNodeId: id }));
  return true;
}

/** Expands or collapses every folder in the tree at once. */
export function setAllFoldersExpanded(store: RendererStore, expanded: boolean): void {
  store.update((state) => {
    const folderIds = [...state.nodes.values()]
      .filter((node) => node.kind === "folder")
      .map((node) => node.id);
    const expandedIds = new Set(expanded ? folderIds : []);
    return withFolderExpansion(state, expandedIds);
  });
}

/**
 * @name withFolderExpansion
 * @description The state after expanding or collapsing folders in bulk. The
 * inbox follows the folders, and long folders return to their cap.
 * @example
 * store.update((state) => withFolderExpansion(state, new Set()));
 */
export function withFolderExpansion(
  state: RendererState,
  expandedIds: ReadonlySet<string>,
): RendererState {
  const treeView = state.treeView && {
    ...state.treeView,
    inboxOpen: expandedIds.size > 0,
    shownIds: new Set<string>(),
  };
  return {
    ...state,
    expandedIds,
    treeView,
    visibleIds: visibleRows({ ...state, expandedIds, treeView }),
  };
}

/**
 * Starts the inline rename of the open note — the same editing state the
 * sidebar's own F2 uses, pointed at the open note instead of the focused row.
 */
export function renameCurrentNote(store: RendererStore): boolean {
  const state = store.getState();
  const noteId = focusedPaneNoteId(state);
  if (noteId === null) {
    return false;
  }
  if (state.editingNodeId === noteId) {
    return true;
  }
  revealNodeInTree(store, noteId);
  store.setEditingNode(noteId);
  return true;
}
