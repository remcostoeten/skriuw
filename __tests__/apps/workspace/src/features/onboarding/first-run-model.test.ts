import assert from "node:assert/strict";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { test } from "vitest";
import { completeFirstRun, firstRunStep } from "@/features/onboarding/first-run-model";

type Note = { id: string; words: number; deletedAt?: number };

function state(settings: Record<string, unknown>, notes: readonly Note[]): RendererState {
  return {
    settings,
    sourceNodes: new Map(
      notes.map((note) => [
        note.id,
        { id: note.id, kind: "note", deletedAt: note.deletedAt ?? null },
      ]),
    ),
    documents: new Map(notes.map((note) => [note.id, { wordCount: note.words }])),
  } as unknown as RendererState;
}

const seeded = { starterSeedNoteIds: ["welcome"] };
const welcome = { id: "welcome", words: 40 };

test("the path runs from the offer to the first written note", () => {
  assert.equal(firstRunStep(state(seeded, [welcome])), "offer");
  assert.equal(firstRunStep(state(seeded, [welcome, { id: "mine", words: 0 }])), "writing");
  assert.equal(firstRunStep(state(seeded, [welcome, { id: "mine", words: 3 }])), "written");
});

test("trashed notes do not count", () => {
  const trashed = { id: "mine", words: 3, deletedAt: 1 };

  assert.equal(firstRunStep(state(seeded, [welcome, trashed])), "offer");
});

test("a finished, skipped or never-seeded workspace shows nothing", () => {
  assert.equal(firstRunStep(state(completeFirstRun(seeded), [welcome])), null);
  assert.equal(firstRunStep(state({}, [welcome])), null);
});
