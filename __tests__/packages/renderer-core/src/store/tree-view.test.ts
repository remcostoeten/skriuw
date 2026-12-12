import assert from "node:assert/strict";
import { test } from "vitest";
import type {
  WorkspaceNode,
  WorkspaceSnapshot,
} from "../../../../../packages/renderer-core/src/contracts/workspace";
import {
  DATABASE_VIEWS_KEY,
  databaseViewOperation,
  defaultDatabaseView,
  readDatabaseView,
} from "../../../../../packages/renderer-core/src/database/config";
import { JOURNAL_ROOT_ID } from "../../../../../packages/renderer-core/src/journal/constants";
import {
  createInitialState,
  createRendererStore,
} from "../../../../../packages/renderer-core/src/store/store";
import {
  INBOX_ROW_ID,
  INITIAL_TREE_VIEW,
  LONG_FOLDER_CAP,
  activeSpaceId,
  hiddenNoteCount,
  moreRowId,
  nearestSpaceId,
  rowDepth,
  spaceIds,
  spaceNoteIds,
  spaceOperation,
  withNodeRevealed,
  withTreeView,
} from "../../../../../packages/renderer-core/src/store/tree-view";
import type { RendererStore } from "../../../../../packages/renderer-core/src/store/types";

const LOG_COUNT = 30;

function node(
  id: string,
  kind: WorkspaceNode["kind"],
  parentId: string | null,
  rank: number,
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
    pinnedAt: null,
  };
}

function snapshot(): WorkspaceSnapshot {
  const logs = Array.from({ length: LOG_COUNT }, (_, index) =>
    node(`log-${index}`, "note", "logs", index),
  );
  return {
    protocolVersion: 1,
    activeNoteId: "plan",
    nodes: [
      node("work", "folder", null, 1),
      node("booking", "folder", "work", 1),
      node("plan", "note", "booking", 1),
      node("work-loose", "note", "work", 2),
      node("home", "folder", null, 2),
      node("kitchen", "folder", "home", 1),
      node("samples", "note", "kitchen", 1),
      node("logs", "folder", null, 3),
      ...logs,
      node("root-loose", "note", null, 4),
      node(JOURNAL_ROOT_ID, "folder", null, 5),
      node("entry", "note", JOURNAL_ROOT_ID, 1),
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

function storeWith(spaces: readonly string[], expanded: readonly string[] = []): RendererStore {
  const store = createRendererStore(createInitialState(snapshot(), expanded));
  store.update((state) => withTreeView(state, INITIAL_TREE_VIEW));
  spaces.forEach((id, index) => mark(store, id, index + 1));
  return store;
}

function mark(store: RendererStore, id: string, at: number | null): void {
  store.applyOperations([spaceOperation(store.getState().settings, id, at, 50)]);
}

function open(store: RendererStore, spaceId: string | null): void {
  store.update((state) => withTreeView(state, { spaceId }));
}

test("without spaces the tree keeps its plain order and has no inbox", () => {
  const { visibleIds } = storeWith([]).getState();
  assert.deepEqual(visibleIds, ["work", "home", "logs", "root-loose"]);
});

test("a state without a tree view keeps the plain tree, marked folders included", () => {
  const store = createRendererStore(createInitialState(snapshot(), ["logs"]));
  mark(store, "work", 1);
  const { visibleIds } = store.getState();
  assert.equal(visibleIds.length, 4 + LOG_COUNT);
  assert.ok(!visibleIds.some((id) => id.startsWith("@")));
});

test("an open space shows its own rows with its loose notes in the inbox", () => {
  const store = storeWith(["work", "home"], ["booking"]);
  open(store, "work");
  const state = store.getState();
  assert.deepEqual(state.visibleIds, [INBOX_ROW_ID, "work-loose", "booking", "plan"]);
  assert.deepEqual(
    state.visibleIds.map((id) => rowDepth(state, id)),
    [1, 2, 1, 2],
  );
  open(store, null);
  assert.deepEqual(store.getState().visibleIds, [
    INBOX_ROW_ID,
    "root-loose",
    "work",
    "home",
    "logs",
  ]);
});

test("a space that holds only notes lists them without an inbox", () => {
  const store = storeWith(["kitchen"]);
  open(store, "kitchen");
  assert.deepEqual(store.getState().visibleIds, ["samples"]);
});

test("a space inside another space belongs to itself only", () => {
  const store = storeWith(["home", "kitchen"], ["home", "kitchen"]);
  assert.equal(nearestSpaceId(store.getState(), "samples"), "kitchen");
  open(store, "home");
  assert.deepEqual(store.getState().visibleIds, []);
  open(store, null);
  assert.ok(store.getState().visibleIds.includes("samples"));
});

test("a long folder is capped and opens in full from its more row", () => {
  const store = storeWith([], ["logs"]);
  const capped = store.getState();
  const more = moreRowId("logs");
  assert.equal(
    capped.visibleIds.indexOf(more),
    capped.visibleIds.indexOf("log-0") + LONG_FOLDER_CAP,
  );
  assert.equal(hiddenNoteCount(capped, "logs"), LOG_COUNT - LONG_FOLDER_CAP);
  store.update((state) => withNodeRevealed(state, "log-25"));
  const revealed = store.getState();
  assert.ok(revealed.visibleIds.includes("log-25"));
  assert.ok(!revealed.visibleIds.includes("log-24"));
  store.update((state) => withTreeView(state, { shownIds: new Set(["logs"]) }));
  assert.ok(store.getState().visibleIds.includes("log-24"));
  store.toggleExpanded("logs");
  assert.equal(store.getState().treeView?.shownIds.size, 0);
});

test("select all and ranges never pick up rows that stand for no node", () => {
  const store = storeWith(["work"], ["logs"]);
  store.selectAllTreeNodes();
  const selected = [...store.getState().selectedNodeIds];
  assert.ok(selected.length > 0 && selected.every((id) => store.getState().nodes.has(id)));
});

test("another space starts without a selection", () => {
  const store = storeWith(["work", "home"]);
  store.selectTreeNode("booking", "replace");
  open(store, "home");
  assert.equal(store.getState().selectedNodeIds.size, 0);
});

test("opening a note elsewhere moves the sidebar to its space, a journal entry does not", () => {
  const store = storeWith(["work", "home"]);
  open(store, "work");
  store.setActiveNote("entry");
  assert.equal(activeSpaceId(store.getState()), "work");
  store.setActiveNote("samples");
  assert.equal(activeSpaceId(store.getState()), "home");
  assert.ok(store.getState().visibleIds.includes("samples"));
  store.setActiveNote("root-loose");
  assert.equal(activeSpaceId(store.getState()), null);
});

test("note order follows the open space", () => {
  const store = storeWith(["work"]);
  open(store, "work");
  assert.deepEqual(spaceNoteIds(store.getState()), ["plan", "work-loose"]);
});

test("a trashed space falls back to every note and returns with the folder", () => {
  const store = storeWith(["work"]);
  open(store, "work");
  store.applyOperations([{ type: "trash_subtree", rootId: "work", at: 60 }]);
  assert.equal(activeSpaceId(store.getState()), null);
  assert.ok(store.getState().visibleIds.includes("home"));
  store.applyOperations([
    {
      type: "restore_subtree",
      rootId: "work",
      placement: { parentId: null, position: { type: "last" } },
      at: 61,
    },
  ]);
  assert.equal(activeSpaceId(store.getState()), "work");
});

test("the marker keeps a folder's database layout and leaves nothing behind when cleared", () => {
  const store = storeWith([]);
  const board = { ...defaultDatabaseView("work"), layout: "board" as const, updatedAt: 2 };
  store.applyOperations([databaseViewOperation(store.getState().settings, "work", board)]);
  mark(store, "work", 7);
  function stored() {
    return readDatabaseView(store.getState().settings[DATABASE_VIEWS_KEY], "work").view;
  }
  assert.equal(stored().layout, "board");
  assert.equal(stored().space, 7);
  mark(store, "work", null);
  assert.equal(stored().layout, "board");
  assert.deepEqual(spaceIds(store.getState()), []);

  mark(store, "home", 8);
  assert.deepEqual(spaceOperation(store.getState().settings, "home", null, 9), {
    type: "set_database_view",
    folderId: "home",
    view: null,
  });
});

test("spaces are listed oldest first", () => {
  const store = storeWith([]);
  mark(store, "home", 5);
  mark(store, "work", 3);
  assert.deepEqual(spaceIds(store.getState()), ["work", "home"]);
});
