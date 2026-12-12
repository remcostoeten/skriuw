import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { WorkspaceNode, WorkspaceSnapshot } from "@skriuw/renderer-core/contracts/workspace";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import {
  INBOX_ROW_ID,
  INITIAL_TREE_VIEW,
  activeSpaceId,
  moreRowId,
  spaceIds,
  withTreeView,
} from "@skriuw/renderer-core/store/tree-view";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { selectPinnedIds } from "@/features/sidebar/pinned-ids";
import { searchSpaces } from "@/features/sidebar/search/match";
import {
  createNoteInSpace,
  createSpace,
  makeSpace,
  openSpace,
  openSpaceAt,
  spaceCandidates,
  spaceMark,
  toggleLongFolder,
  turnSpaceIntoFolder,
} from "@/features/sidebar/spaces/operations";
import { selectSpaceNoteCounts } from "@/features/sidebar/tree/note-counts";
import { setupTauriInvokeStub } from "../../../shared/tauri-stub";

setupTauriInvokeStub();

function node(
  id: string,
  kind: WorkspaceNode["kind"],
  parentId: string | null,
  rank: number,
  pinnedAt: number | null = null,
): WorkspaceNode {
  return {
    id,
    kind,
    parentId,
    rank,
    title: id,
    icon: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    pinnedAt,
  };
}

function snapshot(): WorkspaceSnapshot {
  return {
    protocolVersion: 1,
    activeNoteId: "plan",
    nodes: [
      node("Work", "folder", null, 1, 9),
      node("Booking", "folder", "Work", 1),
      node("plan", "note", "Booking", 1, 5),
      node("Personal", "folder", null, 2),
      node("plan the garden", "note", "Personal", 1, 6),
      node("Prompts", "folder", null, 3),
      ...Array.from({ length: 25 }, (_, index) =>
        node(`prompt-${index}`, "note", "Prompts", index),
      ),
    ],
    documents: [],
    historyHeaders: [],
    settings: {
      settingsVersion: 1,
      theme: "system",
      compactSidebar: false,
      showPageIcons: true,
      rememberLastNote: true,
      editorFont: "sans",
      editorLineHeight: "1.6",
      showLineNumbers: false,
      editorPlaceholder: "Start writing",
    },
  };
}

let store: RendererStore;

beforeEach(() => {
  vi.useFakeTimers({ now: 100 });
  store = createRendererStore(createInitialState(snapshot(), []));
  store.update((state) => withTreeView(state, INITIAL_TREE_VIEW));
});

afterEach(() => {
  vi.useRealTimers();
});

function addSpace(id: string): (() => void) | null {
  const undo = makeSpace(store, id);
  vi.advanceTimersByTime(1);
  return undo;
}

test("a folder becomes the open space and undo puts it back", () => {
  const undo = addSpace("Work");
  assert.equal(activeSpaceId(store.getState()), "Work");
  assert.equal(store.getState().nodes.get("Work")?.parentId, null);
  undo?.();
  assert.deepEqual(spaceIds(store.getState()), []);
  assert.equal(activeSpaceId(store.getState()), null);
});

test("turning a space into a folder shows it in the tree, and undo keeps its place", () => {
  addSpace("Work");
  addSpace("Personal");
  openSpace(store, "Work");
  const undo = turnSpaceIntoFolder(store, "Work");
  assert.deepEqual(spaceIds(store.getState()), ["Personal"]);
  assert.equal(store.getState().focusedNodeId, "Work");
  undo?.();
  assert.deepEqual(spaceIds(store.getState()), ["Work", "Personal"]);
  assert.equal(activeSpaceId(store.getState()), "Work");
});

test("a new space opens empty and its first note lands in it", () => {
  createSpace(store, "Side projects");
  const spaceId = activeSpaceId(store.getState());
  assert.equal(store.getState().nodes.get(spaceId ?? "")?.title, "Side projects");
  assert.deepEqual(store.getState().visibleIds, []);
  createNoteInSpace(store);
  const noteId = store.getState().activeNoteId ?? "";
  assert.equal(store.getState().nodes.get(noteId)?.parentId, spaceId);
  assert.deepEqual(store.getState().visibleIds, [noteId]);
});

test("a note created behind a closed inbox opens the inbox", () => {
  addSpace("Work");
  store.update((state) => withTreeView(state, { inboxOpen: false }));
  createNoteInSpace(store);
  const state = store.getState();
  assert.equal(state.visibleIds[0], INBOX_ROW_ID);
  assert.ok(state.visibleIds.includes(state.activeNoteId ?? ""));
});

test("digits open every note or the space at that position", () => {
  addSpace("Work");
  addSpace("Personal");
  assert.ok(openSpaceAt(store, 1));
  assert.equal(activeSpaceId(store.getState()), "Work");
  assert.ok(openSpaceAt(store, 0));
  assert.equal(activeSpaceId(store.getState()), null);
  assert.equal(openSpaceAt(store, 3), false);
});

test("pins, counts and search follow the spaces", () => {
  addSpace("Work");
  addSpace("Personal");
  openSpace(store, "Work");
  assert.deepEqual(selectPinnedIds(store.getState()), ["plan"]);
  assert.deepEqual(
    [...selectSpaceNoteCounts(store.getState())],
    [
      ["Work", 1],
      ["Personal", 1],
    ],
  );
  const groups = searchSpaces(store.getState(), "p", 10);
  assert.deepEqual(
    groups.map((group) => group.spaceId),
    ["Work", "Personal", null],
  );
});

test("folder suggestions skip spaces and list the largest first", () => {
  addSpace("Work");
  assert.deepEqual(
    spaceCandidates(store.getState(), "").map((folder) => folder.title),
    ["Prompts", "Booking", "Personal"],
  );
});

test("a second letter tells spaces with the same initial apart", () => {
  addSpace("Work");
  addSpace("Personal");
  assert.equal(spaceMark(store.getState(), "Personal"), "P");
  addSpace("Prompts");
  assert.equal(spaceMark(store.getState(), "Personal"), "Pe");
  assert.equal(spaceMark(store.getState(), "Prompts"), "Pr");
});

test("the more row opens a long folder in place and caps it again", () => {
  store.toggleExpanded("Prompts");
  toggleLongFolder(store, moreRowId("Prompts"));
  assert.equal(store.getState().focusedNodeId, "prompt-12");
  assert.ok(store.getState().visibleIds.includes("prompt-24"));
  toggleLongFolder(store, moreRowId("Prompts"));
  assert.ok(!store.getState().visibleIds.includes("prompt-24"));
});
