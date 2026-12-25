import assert from "node:assert/strict";
import { test } from "vitest";
import { syncEnabled, syncTone } from "../../../../../packages/renderer-core/src/sync/status";

test("a paused or signed-out device is not linked and says so in its tone", () => {
  assert.equal(syncEnabled({ state: "localOnly" }), false);
  assert.equal(syncEnabled({ state: "authenticationRequired" }), false);
  assert.equal(syncEnabled({ state: "offline" }), true);
  assert.equal(syncTone({ state: "localOnly" }), "offline");
  assert.equal(syncTone({ state: "authenticationRequired" }), "attention");
});
