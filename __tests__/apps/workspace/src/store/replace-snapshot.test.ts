import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceSnapshot } from "@skriuw/renderer-core/contracts/workspace";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";

function snapshot(markdown: string, revision: number): WorkspaceSnapshot {
  return {
    protocolVersion: 1,
    activeNoteId: "note",
    nodes: [
      {
        id: "note",
        kind: "note",
        parentId: null,
        rank: 100,
        title: "Note",
        icon: null,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
        pinnedAt: null,
      },
    ],
    documents: [
      { noteId: "note", documentJson: { type: "doc" }, markdown, revision, wordCount: 1 },
    ],
    settings: { version: 1, hotkeys: {} },
    historyHeaders: [],
  } as unknown as WorkspaceSnapshot;
}

function storedMarkdown(restored: WorkspaceSnapshot, keepNewerDocuments?: boolean) {
  const store = createRendererStore(createInitialState(snapshot("written later", 3)));
  store.replaceFromSnapshot(
    restored,
    keepNewerDocuments === undefined ? undefined : { keepNewerDocuments },
  );
  return store.getState().documents.get("note")?.markdown;
}

test("a reconcile keeps a document that is newer than the snapshot", () => {
  assert.equal(storedMarkdown(snapshot("backed up", 1)), "written later");
});

test("a restored workspace replaces documents even though their revision is older", () => {
  assert.equal(storedMarkdown(snapshot("backed up", 1), false), "backed up");
});
