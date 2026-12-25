import assert from "node:assert/strict";
import { test } from "vitest";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { AI_EDITOR_ACTIONS, aiActionRefusal } from "@/features/ai/actions/catalog";
import { LOCKED_NOTE_AI_REFUSAL, transcriptionRefusal } from "@/features/ai/locked-note";

function stateWith(lockedAt: number | null): RendererState {
  return {
    sourceNodes: new Map([["note-1", { id: "note-1", kind: "note", lockedAt }]]),
    documents: new Map([["note-1", { noteId: "note-1", sealed: null }]]),
    noteLock: { unlocked: true },
  } as unknown as RendererState;
}

test("no editor action runs on a locked note, even while unlocked", () => {
  for (const action of AI_EDITOR_ACTIONS) {
    const refusal = aiActionRefusal({
      state: stateWith(1),
      noteId: "note-1",
      action,
      input: "private",
      instruction: "Dutch",
      hasModel: true,
    });
    assert.equal(refusal, LOCKED_NOTE_AI_REFUSAL, action.id);
  }
});

test("speech for a locked note only reaches an on-device model", () => {
  assert.equal(transcriptionRefusal(stateWith(1), "note-1", "local"), null);
  assert.ok(transcriptionRefusal(stateWith(1), "note-1", "openai"));
  assert.equal(transcriptionRefusal(stateWith(null), "note-1", "openai"), null);
});
