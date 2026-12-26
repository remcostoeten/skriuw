import assert from "node:assert/strict";
import { test } from "vitest";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { readableHistoryHeaders } from "@/features/history/versions";

function state(sealed: { keyId: string } | null): RendererState {
  return {
    documents: new Map([["note", { sealed }]]),
    historyHeaders: new Map([["note", [{ id: "v1" }]]]),
  } as unknown as RendererState;
}

test("a sealed note shows none of its earlier versions", () => {
  assert.equal(readableHistoryHeaders(state({ keyId: "k" }), "note"), null);
  assert.equal(readableHistoryHeaders(state(null), "note")?.length, 1);
  assert.equal(readableHistoryHeaders(state(null), null), null);
});
