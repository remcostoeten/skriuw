import { INITIAL_TREE_VIEW, withTreeView } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";

const STORAGE_KEY = "skriuw:open-space:v1";

function readSpaceId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSpaceId(spaceId: string | null): void {
  try {
    if (spaceId === null) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, spaceId);
    }
  } catch {
    return;
  }
}

function selectSpaceId(state: RendererState): string | null {
  return state.treeView?.spaceId ?? null;
}

/**
 * @name restoreTreeView
 * @description Turns the sidebar's tree view on with the space this device had
 * open last, and remembers every later change. A space that no longer exists
 * shows every note.
 * @example
 * const store = createRendererStore(state);
 * restoreTreeView(store);
 */
export function restoreTreeView(store: RendererStore): void {
  store.update((state) => withTreeView(state, { ...INITIAL_TREE_VIEW, spaceId: readSpaceId() }));
  store.subscribe(selectSpaceId, () => writeSpaceId(selectSpaceId(store.getState())));
}
