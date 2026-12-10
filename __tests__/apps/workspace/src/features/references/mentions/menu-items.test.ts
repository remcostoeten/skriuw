import { expect, test } from "vitest";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { mentionMenuItems } from "@/features/references/mentions/menu-items";
import { provideEventMentionSource } from "@/features/references/references/event-source";
import { referenceFixture } from "../fixtures";

function state() {
  const { snapshot, references } = referenceFixture();
  return createRendererStore(createInitialState(snapshot, undefined, references)).getState();
}

provideEventMentionSource({
  subscribe: () => () => undefined,
  describe: () => null,
  open: () => undefined,
  search: (query) =>
    query.toLowerCase().startsWith("den")
      ? [{ mentionId: "dentist", label: "Dentist · Thu 10 Dec", color: null }]
      : [],
  preview: (text) => (text.trim() ? `Create event "${text.trim()}"` : null),
  create: () => null,
});

test("@ lists matching events after notes and offers to create one last", () => {
  const items = mentionMenuItems(state(), "@", "Dent");
  expect(items.map((item) => item.type)).toEqual(["event", "create", "create-event"]);
});

test("a typed clock puts creating the event before creating a note", () => {
  const items = mentionMenuItems(state(), "@", "Lunch 12:30");
  expect(items.map((item) => item.type)).toEqual(["create-event", "create"]);
});
