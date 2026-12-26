import assert from "node:assert/strict";
import { test } from "vitest";
import {
  MAX_CHAT_NOTES,
  chatMaterial,
  chatPrompt,
  chatScopeNoteIds,
  chatTerms,
  retrieveChatNotes,
} from "@/features/ai/chat/retrieval";
import { createHarness, type Seed } from "../../agents/harness";

const SEEDS: Seed[] = [
  { id: "work", kind: "folder", title: "Work" },
  { id: "pricing", kind: "note", title: "Pricing", parentId: "work" },
  { id: "secret", kind: "note", title: "Secret", parentId: "work", lockedAt: 1 },
  ...Array.from({ length: MAX_CHAT_NOTES }, (_, index) => ({
    id: `filler-${index}`,
    kind: "note" as const,
    title: `Filler ${index}`,
    parentId: "work",
  })),
];

const FOLDER = { kind: "folder", folderId: "work" } as const;

test("locked notes are never in scope", () => {
  const ids = chatScopeNoteIds(createHarness(SEEDS).store.getState(), FOLDER);
  assert.equal(ids.includes("pricing"), true);
  assert.equal(ids.includes("secret"), false);
});

test("a question is searched by its words, not its filler", () => {
  assert.deepEqual(chatTerms("What did we decide about pricing?"), ["decide", "pricing"]);
});

test("notes matching more terms come first", async () => {
  const state = createHarness(SEEDS).store.getState();
  const scope = chatScopeNoteIds(state, FOLDER);
  const ids = await retrieveChatNotes(state, scope, "decide pricing", async (term) => [
    { noteId: "filler-1", title: "Filler 1", snippet: "", score: -5 },
    ...(term === "pricing" || term === "decide"
      ? [{ noteId: "pricing", title: "Pricing", snippet: "", score: -1 }]
      : []),
  ]);
  assert.deepEqual(ids, ["filler-1", "pricing"]);
});

test("the prompt drops earlier turns about notes that are locked now", () => {
  const state = createHarness(SEEDS).store.getState();
  const material = chatMaterial(state, FOLDER, ["pricing", "secret"], "price?");
  assert.ok(material.ok);
  assert.deepEqual(
    material.sources.map((source) => source.noteId),
    ["pricing"],
  );
  const prompt = chatPrompt(
    state,
    material.text,
    [{ question: "old", answer: "hidden", sources: [{ noteId: "secret", title: "Secret" }] }],
    "price?",
  );
  assert.equal(prompt.includes("hidden"), false);
});
