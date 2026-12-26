import assert from "node:assert/strict";
import { EditorState } from "prosemirror-state";
import { test } from "vitest";
import { insertTranscript, recordingFileName } from "@/features/ai/voice/audio-note";
import { productSchema, serializeProductMarkdown } from "@/features/editor/schema";

test("a reviewed transcript lands under its recording", () => {
  const doc = productSchema.node("doc", null, [
    productSchema.node("media", { kind: "audio", refId: "take-1", title: "Recording" }),
    productSchema.node("paragraph", null, productSchema.text("after")),
  ]);
  const state = EditorState.create({ doc });

  const tr = insertTranscript(state, "take-1", "first\nsecond\n\nthird");

  assert.ok(tr);
  assert.equal(tr.doc.childCount, 4);
  assert.equal(tr.doc.child(1).textContent, "firstsecond");
  assert.equal(tr.doc.child(2).textContent, "third");
  assert.match(serializeProductMarkdown(tr.doc), /first\nsecond\n\nthird\n\nafter$/);
  assert.equal(insertTranscript(state, "gone", "text"), null);
});

test("recordings are named after their time and container", () => {
  assert.equal(
    recordingFileName(new Date(2026, 0, 5, 9, 7), "audio/mp4"),
    "Recording 2026-01-05 09.07.m4a",
  );
});
