import assert from "node:assert/strict";
import { test } from "vitest";
import { deviceLabel, parseSessions, sessionError } from "@/features/auth/sessions";

test("a user agent reads as a browser on a system", () => {
  assert.equal(
    deviceLabel("Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/130 Safari/537"),
    "Chrome on Windows",
  );
  assert.equal(deviceLabel(""), "Unknown device");
});

test("this device comes first, then the most recently used", () => {
  const sessions = parseSessions(
    [
      { id: "a", token: "t-a", updatedAt: "2026-10-01T00:00:00Z" },
      { id: "b", token: "t-b", updatedAt: "2026-10-03T00:00:00Z" },
      { id: "c", token: "t-c", updatedAt: "2026-10-02T00:00:00Z" },
    ],
    "a",
  );
  assert.deepEqual(
    sessions.map((session) => [session.token, session.current]),
    [
      ["t-a", true],
      ["t-b", false],
      ["t-c", false],
    ],
  );
});

test("an old sign-in is told to sign in again, not that the network failed", () => {
  assert.match(sessionError("SESSION_NOT_FRESH"), /sign back in/);
  assert.match(sessionError(undefined), /Try again/);
});
