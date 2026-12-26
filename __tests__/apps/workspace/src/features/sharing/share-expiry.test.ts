import assert from "node:assert/strict";
import { test } from "vitest";
import { shareExpiresAt } from "@/features/sharing/share-expiry";

test("a choice becomes a time in the future and never stays open", () => {
  const now = 1_800_000_000_000;
  assert.equal(shareExpiresAt("never", now), null);
  assert.equal(shareExpiresAt("7", now), 1_800_000_000 + 7 * 86_400);
});
