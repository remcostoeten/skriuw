import { t } from "@/shared/i18n/translate";
import { moveNode, restoreSubtree, trashSubtrees } from "@/features/notes/operations";
import {
  formatFolderStructure,
  type FolderStructureFormat,
} from "@/features/transfer/folder-structure";
import { showToast } from "@/shared/ui/toast";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { databaseHash } from "@skriuw/renderer-core/route/app-route";
import { selectedTreeRoots } from "@skriuw/renderer-core/store/tree";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { revealNodeInTree, withFolderExpansion } from "@/features/sidebar/tree-state";
import { nextFolderExpansion } from "./expansion";

export { activateNote } from "@/features/notes/navigation";
export {
  createFolder,
  createNote,
  moveNode,
  moveNodes,
  renameNode,
  setNodePinned,
} from "@/features/notes/operations";
export { setAllFoldersExpanded } from "@/features/sidebar/tree-state";
export { openBeside, openNoteInTab } from "@/features/workspace-layout/panes";
export {
  canPublishFolder,
  exportNoteAsMarkdown,
  publishFolderAsSite,
} from "@/features/transfer/actions";
export { canShareNotes, shareNoteAsText } from "@/features/transfer/share-note";
export {
  FOLDER_STRUCTURE_DEPTHS,
  type FolderStructureFormat,
} from "@/features/transfer/folder-structure";

/** Whether a folder row offers "Open as database"; the journal is organized by date instead. */
export function canOpenAsDatabase(id: string): boolean {
  return id !== JOURNAL_ROOT_ID;
}

/** Shows a folder's notes, or every note when `folderId` is null, as a database. */
export function openAsDatabase(folderId: string | null): void {
  window.location.hash = databaseHash(folderId);
}

export function toggleAllFolders(store: RendererStore): void {
  const state = store.getState();
  const expandedIds = nextFolderExpansion(state.nodes, state.expandedIds);
  store.update((current) => withFolderExpansion(current, expandedIds));
}

export function revealNode(store: RendererStore, id: string): void {
  revealNodeInTree(store, id);
}

function isInSubtree(state: RendererState, nodeId: string, rootId: string): boolean {
  let currentId: string | null = nodeId;
  while (currentId !== null) {
    if (currentId === rootId) {
      return true;
    }
    currentId = state.sourceNodes.get(currentId)?.parentId ?? null;
  }
  return false;
}

export function moveTargetFolders(
  state: RendererState,
  movedId: string,
): { id: string; title: string }[] {
  const targets: { id: string; title: string }[] = [];
  for (const node of state.sourceNodes.values()) {
    if (node.kind !== "folder" || node.deletedAt !== null) {
      continue;
    }
    if (isInSubtree(state, node.id, movedId)) {
      continue;
    }
    targets.push({ id: node.id, title: node.title });
  }
  return targets.sort((left, right) => left.title.localeCompare(right.title));
}

export function moveWithinSiblings(store: RendererStore, id: string, direction: -1 | 1): void {
  const state = store.getState();
  const node = state.nodes.get(id);
  if (!node) {
    return;
  }
  const siblings = state.childrenByParent.get(node.parentId) ?? [];
  const index = siblings.indexOf(id);
  const anchorId = siblings[index + direction];
  if (!anchorId) {
    return;
  }
  moveNode(store, id, {
    parentId: node.parentId,
    position: direction === -1 ? { type: "before", anchorId } : { type: "after", anchorId },
  });
}

export function selectedRootsFor(store: RendererStore, id: string): string[] {
  const state = store.getState();
  if (!state.selectedNodeIds.has(id)) {
    return [id];
  }
  return selectedTreeRoots(state.selectedNodeIds, state.nodes);
}

export function trashSelectedNodes(store: RendererStore, id: string): void {
  const roots = selectedRootsFor(store, id);
  const first = roots[0];
  if (first === undefined) {
    return;
  }
  const title = store.getState().nodes.get(first)?.title ?? t("shell.untitled");
  trashSubtrees(store, roots);
  showToast({
    message:
      roots.length === 1
        ? t("sidebar.movedToTrash", { title })
        : t("sidebar.movedItemsToTrash", { count: roots.length }),
    action: {
      label: t("sidebar.undo"),
      run: () => {
        for (const rootId of roots) {
          restoreSubtree(store, rootId);
        }
      },
    },
  });
}

export function copyFolderStructure(
  store: RendererStore,
  id: string,
  format: FolderStructureFormat,
  maxDepth: number | null,
): void {
  const text = formatFolderStructure(store.getState(), id, format, maxDepth);
  if (text === null) {
    return;
  }
  const noun = format === "json" ? "JSON" : t("sidebar.fileTree");
  void navigator.clipboard
    ?.writeText(text)
    .then(() => showToast({ message: t("sidebar.copiedFolderAs", { noun }) }))
    .catch((error: unknown) =>
      showToast({
        message: t("sidebar.copyFailed", {
          noun,
          error: error instanceof Error ? error.message : String(error),
        }),
      }),
    );
}
