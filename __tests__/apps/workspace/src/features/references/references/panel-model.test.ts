import assert from "node:assert/strict";
import { test } from "vitest";
import {
  projectBacklinks,
  projectReferencingNotes,
} from "@/features/references/references/panel-model";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { referenceFixture } from "../fixtures";

function fixtureStore() {
  const { snapshot, references } = referenceFixture();
  return createRendererStore(createInitialState(snapshot, undefined, references));
}

test("backlinks list hydrated referencing notes sorted by title", () => {
  const store = fixtureStore();
  assert.deepEqual(projectBacklinks(store.getState(), "note-a"), [
    { noteId: "note-b", title: "Beta note" },
    { noteId: "note-c", title: "Gamma note" },
  ]);
});

test("backlinks exclude trashed sources without dropping the stored reference", () => {
  const store = fixtureStore();
  store.applyOperations([{ type: "trash_subtree", rootId: "note-b", at: 9 }]);
  assert.deepEqual(projectBacklinks(store.getState(), "note-a"), [
    { noteId: "note-c", title: "Gamma note" },
  ]);
  store.applyOperations([
    {
      type: "restore_subtree",
      rootId: "note-b",
      placement: { parentId: null, position: { type: "last" } },
      at: 11,
    },
  ]);
  assert.equal(projectBacklinks(store.getState(), "note-a").length, 2);
});

test("tag and person detail views project their referencing notes", () => {
  const store = fixtureStore();
  assert.deepEqual(projectReferencingNotes(store.getState(), "tag", "tag-alpha"), [
    { noteId: "note-b", title: "Beta note" },
    { noteId: "note-c", title: "Gamma note" },
  ]);
  assert.deepEqual(projectReferencingNotes(store.getState(), "person", "person-ada"), [
    { noteId: "note-b", title: "Beta note" },
  ]);
});

test("recolor operations flow through the store", () => {
  const store = fixtureStore();
  store.applyReferenceOperations([{ type: "recolor_tag", id: "tag-alpha", color: "#22c55e" }]);
  store.applyReferenceOperations([{ type: "recolor_person", id: "person-ada", color: "#8b5cf6" }]);
  assert.equal(store.getState().tags.get("tag-alpha")?.color, "#22c55e");
  assert.equal(store.getState().people.get("person-ada")?.color, "#8b5cf6");
  store.applyReferenceOperations([{ type: "recolor_tag", id: "tag-alpha", color: null }]);
  assert.equal(store.getState().tags.get("tag-alpha")?.color, null);
});
