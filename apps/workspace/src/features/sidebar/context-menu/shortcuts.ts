import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { requestNoteShare } from "@/features/sharing/share-dialog-controller";
import { requestTemplatePicker } from "@/features/templates/picker";
import { toggleNodeLock } from "@/features/lock/lock";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  createFolderInSpace,
  createNoteIn,
  createNoteInSpace,
  toggleSpace,
} from "../spaces/operations";
import {
  canOpenAsDatabase,
  canPublishFolder,
  createFolder,
  exportNoteAsMarkdown,
  openBeside,
  openNoteInTab,
  publishFolderAsSite,
  selectedRootsFor,
  openAsDatabase,
  setAllFoldersExpanded,
  setNodePinned,
  trashSelectedNodes,
} from "../tree/operations";

export type MenuShortcuts = Record<string, () => void>;

export function itemMenuShortcuts(
  store: RendererStore,
  id: string,
  onMove: (ids: readonly string[]) => void,
): MenuShortcuts {
  const state = store.getState();
  const node = state.nodes.get(id);
  const actions: MenuShortcuts = { d: () => trashSelectedNodes(store, id) };
  if (!node || state.selectedNodeIds.size > 1) {
    return actions;
  }
  const isPinned = (state.sourceNodes.get(id)?.pinnedAt ?? null) !== null;
  Object.assign(actions, {
    r: () => store.setEditingNode(id),
    p: () => setNodePinned(store, id, !isPinned),
    l: () => toggleNodeLock(store, id),
    m: () => onMove(selectedRootsFor(store, id)),
  });
  if (node.kind === "folder") {
    Object.assign(actions, {
      s: () => toggleSpace(store, id),
      n: () => createNoteIn(store, id),
      t: () => requestTemplatePicker(id),
      f: () => createFolder(store, id),
    });
    if (canOpenAsDatabase(id)) actions.o = () => openAsDatabase(id);
    if (canPublishFolder(state, id)) actions.w = () => void publishFolderAsSite(store, id);
  } else {
    Object.assign(actions, {
      o: () => openNoteInTab(store, id),
      b: () => openBeside(store, id),
      e: () => void exportNoteAsMarkdown(store, id),
      s: () => requestNoteShare(id),
    });
  }
  return actions;
}

export function rootMenuShortcuts(store: RendererStore): MenuShortcuts {
  return {
    n: () => createNoteInSpace(store),
    t: () => requestTemplatePicker(null),
    f: () => createFolderInSpace(store),
    e: () => setAllFoldersExpanded(store, true),
    c: () => setAllFoldersExpanded(store, false),
    o: () => openAsDatabase(null),
  };
}

function closeContextMenu(element: HTMLElement): void {
  element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

export function runMenuShortcut(event: ReactKeyboardEvent, actions: MenuShortcuts): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
    return;
  }
  const key = event.key === "Delete" || event.key === "Backspace" ? "d" : event.key.toLowerCase();
  const action = actions[key];
  if (action === undefined) {
    return;
  }
  event.preventDefault();
  closeContextMenu(event.currentTarget as HTMLElement);
  action();
}
