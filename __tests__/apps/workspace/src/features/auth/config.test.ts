import assert from "node:assert/strict";
import { test } from "vitest";
import { resolveAuthConfiguration } from "@/features/auth/config";

test("uses production cloud by default in development and release", () => {
  assert.deepEqual(resolveAuthConfiguration(undefined, true), {
    available: true,
    baseUrl: "https://skriuw-v2-cloud.remcostoeten.workers.dev",
  });
  assert.deepEqual(resolveAuthConfiguration(undefined, false), {
    available: true,
    baseUrl: "https://skriuw-v2-cloud.remcostoeten.workers.dev",
  });
});

test("accepts the https Worker a build was configured with", () => {
  assert.deepEqual(resolveAuthConfiguration("https://sync.example.net/path", false), {
    available: true,
    baseUrl: "https://sync.example.net",
  });
  assert.equal(resolveAuthConfiguration("http://sync.example.net", false).available, false);
  assert.equal(resolveAuthConfiguration("http://localhost:8787", false).available, false);
  assert.equal(resolveAuthConfiguration("http://localhost:8787", true).available, true);
  assert.equal(resolveAuthConfiguration("not a url", false).available, false);
});
