import assert from "node:assert/strict";
import { test } from "vitest";
import { createInitialState } from "@skriuw/renderer-core/store/store";
import { buildMergeSaveDocuments } from "@/features/references/prosemirror/entity-merge";
import { extractReferences } from "@skriuw/renderer-core/references/extract";
import { referenceFixture } from "../fixtures";

function fixtureState() {
  const { snapshot, references } = referenceFixture();
  return createInitialState(snapshot, undefined, references);
}

test("merge rewrites every referencing note onto the target tag", () => {
  const state = fixtureState();
  const operations = buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-beta");

  const noteIds = operations.map((operation) =>
    operation.type === "save_document" ? operation.noteId : null,
  );
  assert.deepEqual(new Set(noteIds), new Set(["note-b", "note-c"]));

  for (const operation of operations) {
    assert.equal(operation.type, "save_document");
    if (operation.type !== "save_document") {
      continue;
    }
    const references = extractReferences(operation.documentJson);
    assert.ok(references.some((reference) => reference.targetId === "tag-beta"));
    assert.ok(!references.some((reference) => reference.targetId === "tag-alpha"));
    assert.equal(operation.expectedRevision, 1);
  }
});

test("merge relabels the rewritten reference to the target name", () => {
  const state = fixtureState();
  const [operation] = buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-beta");
  assert.ok(operation && operation.type === "save_document");
  const json = JSON.stringify(operation.documentJson);
  assert.ok(json.includes('"label":"beta"'));
});

test("merge into an unknown or identical target yields no operations", () => {
  const state = fixtureState();
  assert.deepEqual(buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-alpha"), []);
  assert.deepEqual(buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-missing"), []);
});

test("merge leaves unrelated references in the document untouched", () => {
  const state = fixtureState();
  const [noteB] = buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-beta").filter(
    (operation) => operation.type === "save_document" && operation.noteId === "note-b",
  );
  assert.ok(noteB && noteB.type === "save_document");
  const references = extractReferences(noteB.documentJson);
  assert.ok(references.some((reference) => reference.targetId === "note-a"));
  assert.ok(references.some((reference) => reference.targetId === "person-ada"));
});

test("merge moves tasks onto the target tag without duplicating it", () => {
  const base = fixtureState();
  const task = {
    id: "task-1",
    title: "Tagged",
    status: "todo" as const,
    priority: "medium" as const,
    dueDate: null,
    description: "",
    tagIds: ["tag-alpha", "tag-beta"],
    assigneeIds: [],
    source: null,
    detachedAt: null,
    createdAt: 1,
    updatedAt: 1,
  };
  const state = { ...base, tasks: new Map([[task.id, task]]) };
  const update = buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-beta").find(
    (operation) => operation.type === "update_task",
  );
  assert.ok(update && update.type === "update_task");
  assert.deepEqual(update.task.tagIds, ["tag-beta"]);
});

test("merge moves person properties so the old person can be deleted", () => {
  const base = fixtureState();
  const [sourceId, targetId] = [...base.people.keys()];
  assert.ok(sourceId && targetId);
  const property = {
    id: "property-1",
    noteId: "note-b",
    name: "Owner",
    position: 0,
    options: [],
    value: { type: "person" as const, valueVersion: 1 as const, value: [sourceId, targetId] },
  };
  const state = { ...base, propertiesByNoteId: new Map([["note-b", [property]]]) };
  const update = buildMergeSaveDocuments(state, "person", sourceId, targetId).find(
    (operation) => operation.type === "set_note_property",
  );
  assert.ok(update && update.type === "set_note_property");
  assert.deepEqual(update.property.value.value, [targetId]);
});

test("merge rewrites an opened locked note that the backlink index no longer lists", () => {
  const base = fixtureState();
  const node = base.sourceNodes.get("note-b");
  assert.ok(node);
  const state = {
    ...base,
    sourceNodes: new Map(base.sourceNodes).set("note-b", { ...node, lockedAt: 1 }),
    incomingReferences: new Map(),
  };
  const noteIds = buildMergeSaveDocuments(state, "tag", "tag-alpha", "tag-beta").map((operation) =>
    operation.type === "save_document" ? operation.noteId : null,
  );
  assert.deepEqual(noteIds, ["note-b"]);
});
