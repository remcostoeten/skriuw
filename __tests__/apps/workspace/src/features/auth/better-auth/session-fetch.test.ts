import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { sessionFetch } from "@/features/auth/better-auth/session-fetch";
import { forgetSessionToken, rememberSessionToken } from "@/features/auth/session";
import { setupTauriInvokeStub } from "../../../shared/tauri-stub";

const SESSION = "https://cloud.example/api/auth/get-session";
const SIGN_IN = "https://cloud.example/api/auth/sign-in/email";
let requested: string[] = [];

beforeEach(async () => {
  setupTauriInvokeStub();
  await forgetSessionToken();
  requested = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requested.push(url);
    return Response.json({ user: {} });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a signed-out desktop reads an empty session without a request", async () => {
  const response = await sessionFetch(SESSION);

  assert.equal(await response.json(), null);
  assert.deepEqual(requested, []);
});

test("signing in on a signed-out desktop still reaches the server", async () => {
  await sessionFetch(SIGN_IN, { method: "POST" });

  assert.deepEqual(requested, [SIGN_IN]);
});

test("a desktop with a credential asks the server for its session", async () => {
  await rememberSessionToken("token");

  await sessionFetch(SESSION);

  assert.deepEqual(requested, [SESSION]);
});

test("the browser always asks the server for its session", async () => {
  vi.stubGlobal("window", {});

  await sessionFetch(SESSION);

  assert.deepEqual(requested, [SESSION]);
});
