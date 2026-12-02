import assert from "node:assert/strict";
import { test } from "vitest";
import { formatLongDate } from "@skriuw/renderer-core/journal/dates";
import {
  referenceAriaLabel,
  referenceText,
  resolveReference,
} from "@/features/references/references/resolver";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { referenceFixture } from "../fixtures";

function fixtureStore() {
  const { snapshot, references } = referenceFixture();
  return createRendererStore(createInitialState(snapshot, undefined, references));
}

test("resolution reads the current name for every kind by stable identifier", () => {
  const store = fixtureStore();
  const state = store.getState();
  assert.deepEqual(resolveReference(state, "tag", "tag-alpha", "stale"), {
    label: "alpha",
    availability: "resolved",
  });
  assert.deepEqual(resolveReference(state, "person", "person-ada", "stale"), {
    label: "Ada",
    availability: "resolved",
  });
  assert.deepEqual(resolveReference(state, "note", "note-a", "stale"), {
    label: "Alpha note",
    availability: "resolved",
  });
});

test("rename updates resolution immediately without touching stored labels", () => {
  const store = fixtureStore();
  store.applyReferenceOperations([{ type: "rename_tag", id: "tag-alpha", name: "omega" }]);
  const resolved = resolveReference(store.getState(), "tag", "tag-alpha", "alpha");
  assert.deepEqual(resolved, { label: "omega", availability: "resolved" });
  assert.equal(referenceText("tag", resolved), "#omega");
});

test("trashed note targets resolve to an unavailable state with their old title", () => {
  const store = fixtureStore();
  store.applyOperations([{ type: "trash_subtree", rootId: "note-a", at: 9 }]);
  const resolved = resolveReference(store.getState(), "note", "note-a", "stale");
  assert.deepEqual(resolved, { label: "Alpha note", availability: "unavailable" });
  assert.equal(referenceAriaLabel("note", resolved), "Note Alpha note, unavailable");
});

test("deleted targets keep the last committed label as unresolved text", () => {
  const store = fixtureStore();
  store.applyReferenceOperations([{ type: "delete_person", id: "person-ada" }]);
  store.applyOperations([
    { type: "trash_subtree", rootId: "note-a", at: 9 },
    { type: "purge_subtree", rootId: "note-a", trashedBefore: 10 },
  ]);
  const person = resolveReference(store.getState(), "person", "person-ada", "Ada");
  assert.deepEqual(person, { label: "Ada", availability: "unresolved" });
  assert.equal(referenceAriaLabel("person", person), "Person Ada, no longer exists");
  const note = resolveReference(store.getState(), "note", "note-a", "Alpha note");
  assert.deepEqual(note, { label: "Alpha note", availability: "unresolved" });
});

test("day and event mentions resolve by the token table", () => {
  const state = fixtureStore().getState();
  const day = resolveReference(state, "day", "2026-11-30", "2026-11-30");
  assert.deepEqual(day, { label: "2026-11-30", availability: "resolved" });
  assert.equal(referenceText("day", day), "2026-11-30");
  assert.equal(referenceAriaLabel("day", day), `Day ${formatLongDate("2026-11-30")}`);

  const inert = resolveReference(state, "day", "2026-11-30", "2026-11-30", "inert");
  assert.equal(inert.availability, "inert");

  const event = resolveReference(state, "event", "dentist", "Dentist");
  assert.deepEqual(event, { label: "Dentist", availability: "inert" });
  assert.equal(referenceAriaLabel("event", event), "Event Dentist");

  const broken = resolveReference(state, "day", "2026-02-30", "soon");
  assert.equal(broken.availability, "unresolved");
  assert.equal(referenceAriaLabel("day", broken), "Day soon, no longer exists");
});
