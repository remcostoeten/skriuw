import { t } from "@/shared/i18n/translate";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import { DATABASE_VIEWS_KEY, readSpaceMarkers } from "@skriuw/renderer-core/database/config";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import {
  activeSpaceId,
  moreRowFolderId,
  nearestSpaceId,
  spaceIds,
  spaceOperation,
  withTreeView,
} from "@skriuw/renderer-core/store/tree-view";
import type { NodeRecord, RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { createFolder, createNote } from "@/features/notes/operations";
import { revealNodeInTree } from "@/features/sidebar/tree-state";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";

const MAX_FOLDER_MATCHES = 6;

function commitSpaceChange(
  store: RendererStore,
  plan: (state: RendererState) => WorkspaceOperation[],
): boolean {
  try {
    const operations = plan(store.getState());
    commitOperations(store, operations).catch((error: unknown) => {
      console.error("space change rejected", error);
      showToast({ message: t("sidebar.spaceChangeFailed") });
    });
    return true;
  } catch (error) {
    showToast({
      message: error instanceof Error ? error.message : t("sidebar.spaceChangeFailed"),
    });
    return false;
  }
}

/** Shows one space, or every note when `spaceId` is null. */
export function openSpace(store: RendererStore, spaceId: string | null): void {
  store.update((state) => {
    const next = withTreeView(state, { spaceId });
    const first = next.visibleIds[0] ?? null;
    const visible = next.focusedNodeId !== null && next.visibleIds.includes(next.focusedNodeId);
    return visible ? next : { ...next, focusedNodeId: first };
  });
}

/**
 * @name openSpaceAt
 * @description Opens a space by its place in the switcher: 0 is every note, 1
 * the first space. Returns false when no space sits there.
 * @example
 * openSpaceAt(store, 2);
 */
export function openSpaceAt(store: RendererStore, position: number): boolean {
  const spaceId = position === 0 ? null : spaceIds(store.getState())[position - 1];
  if (spaceId === undefined) {
    return false;
  }
  openSpace(store, spaceId);
  return true;
}

/** Makes a folder a space and opens it. Returns the undo its toast offers, or null when it failed. */
export function makeSpace(store: RendererStore, folderId: string): (() => void) | null {
  const state = store.getState();
  const previous = activeSpaceId(state);
  const title = state.nodes.get(folderId)?.title ?? t("sidebar.folderFallback");
  const at = Date.now();
  if (
    !commitSpaceChange(store, (current) => [spaceOperation(current.settings, folderId, at, at)])
  ) {
    return null;
  }
  store.update((current) => withTreeView(current, { inboxOpen: true }));
  openSpace(store, folderId);
  function undo(): void {
    clearSpace(store, folderId);
    openSpace(store, previous);
  }
  showToast({
    message: t("sidebar.isSpace", { title }),
    action: { label: t("sidebar.undo"), run: undo },
  });
  return undo;
}

function clearSpace(store: RendererStore, folderId: string): boolean {
  return commitSpaceChange(store, (state) => [
    spaceOperation(state.settings, folderId, null, Date.now()),
  ]);
}

/** Turns a space back into a folder. Returns the undo its toast offers, or null when it failed. */
export function turnSpaceIntoFolder(store: RendererStore, folderId: string): (() => void) | null {
  const state = store.getState();
  const title = state.nodes.get(folderId)?.title ?? t("sidebar.spaceFallback");
  const wasOpen = activeSpaceId(state) === folderId;
  const at = spaceMarkedAt(state, folderId);
  if (!clearSpace(store, folderId)) {
    return null;
  }
  if (wasOpen) {
    openSpace(store, nearestSpaceId(store.getState(), folderId));
    revealNodeInTree(store, folderId);
  }
  function undo(): void {
    commitSpaceChange(store, (current) => [
      spaceOperation(current.settings, folderId, at, Date.now()),
    ]);
    if (wasOpen) {
      openSpace(store, folderId);
    }
  }
  showToast({
    message: t("sidebar.isFolder", { title }),
    action: { label: t("sidebar.undo"), run: undo },
  });
  return undo;
}

/** Makes a folder a space, or turns the space back into a folder. */
export function toggleSpace(store: RendererStore, folderId: string): void {
  if (spaceIds(store.getState()).includes(folderId)) {
    turnSpaceIntoFolder(store, folderId);
  } else {
    makeSpace(store, folderId);
  }
}

function spaceMarkedAt(state: RendererState, folderId: string): number {
  const marker = readSpaceMarkers(state.settings[DATABASE_VIEWS_KEY]).find(
    (candidate) => candidate.folderId === folderId,
  );
  return marker?.at ?? Date.now();
}

export function createSpace(store: RendererStore, title: string): void {
  const id = crypto.randomUUID();
  const at = Date.now();
  const created = commitSpaceChange(store, (state) => [
    {
      type: "create_folder",
      id,
      title,
      placement: { parentId: null, position: { type: "last" } },
      at,
    },
    spaceOperation(state.settings, id, at, at),
  ]);
  if (created) {
    openSpace(store, id);
  }
}

/** Creates a note in the open space, or at the top level when every note shows. */
export function createNoteInSpace(store: RendererStore): void {
  createNoteIn(store, activeSpaceId(store.getState()));
}

/** Creates a note in a folder and opens whatever would hide its row. */
export function createNoteIn(store: RendererStore, folderId: string | null): void {
  createNote(store, folderId);
  const noteId = store.getState().activeNoteId;
  if (noteId !== null) {
    revealNodeInTree(store, noteId);
  }
}

export function createFolderInSpace(store: RendererStore): void {
  createFolder(store, activeSpaceId(store.getState()));
}

export function toggleInbox(store: RendererStore): void {
  store.update((state) => withTreeView(state, { inboxOpen: !(state.treeView?.inboxOpen ?? true) }));
}

/** Shows a long folder in full, or caps it again, keeping focus on the edge of the change. */
export function toggleLongFolder(store: RendererStore, rowId: string): void {
  const folderId = moreRowFolderId(rowId);
  if (folderId === null) {
    return;
  }
  store.update((state) => {
    const shownIds = new Set(state.treeView?.shownIds);
    const position = state.visibleIds.indexOf(rowId);
    if (shownIds.delete(folderId)) {
      return { ...withTreeView(state, { shownIds }), focusedNodeId: rowId };
    }
    shownIds.add(folderId);
    const next = withTreeView(state, { shownIds });
    return { ...next, focusedNodeId: next.visibleIds[position] ?? rowId };
  });
}

/**
 * @name spaceCandidates
 * @description Folders that can become a space and match the typed text,
 * largest first.
 * @example
 * spaceCandidates(store.getState(), "garden")[0]?.title; // "Garden"
 */
export function spaceCandidates(state: RendererState, query: string): NodeRecord[] {
  const spaces = new Set(spaceIds(state));
  const text = query.trim().toLowerCase();
  return [...state.nodes.values()]
    .filter(
      (node) =>
        node.kind === "folder" &&
        node.id !== JOURNAL_ROOT_ID &&
        !spaces.has(node.id) &&
        node.title.toLowerCase().includes(text),
    )
    .sort((left, right) => right.descendantCount - left.descendantCount)
    .slice(0, MAX_FOLDER_MATCHES);
}

/**
 * @name spaceMark
 * @description The one or two letters that stand for a space. A second letter
 * is added when another space starts with the same one.
 * @example
 * spaceMark(state, spaceId); // "W"
 */
export function spaceMark(state: RendererState, spaceId: string): string {
  const letters = [...(state.nodes.get(spaceId)?.title.trim() ?? "")];
  const first = (letters[0] ?? "?").toUpperCase();
  const shared = spaceIds(state).some(
    (id) =>
      id !== spaceId && [...(state.nodes.get(id)?.title.trim() ?? "")][0]?.toUpperCase() === first,
  );
  return shared ? `${first}${(letters[1] ?? "").toLowerCase()}` : first;
}
