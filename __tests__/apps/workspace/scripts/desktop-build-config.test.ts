import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { desktopBuildConfig } from "../../../../apps/workspace/scripts/desktop-build-config";

const tauriConfig: { app: { security: { csp: string; devCsp: string } } } = JSON.parse(
  readFileSync(
    new URL("../../../../apps/workspace/src-tauri/tauri.conf.json", import.meta.url),
    "utf8",
  ),
);

function connectSources(csp: string): string[] {
  const directive = csp.split("; ").find((part) => part.startsWith("connect-src "));
  return directive?.split(" ").slice(1) ?? [];
}

test("the release policy reaches the hosted Workers and no local or wildcard host", () => {
  const sources = connectSources(tauriConfig.app.security.csp);
  assert.ok(sources.includes("https://skriuw-v2-cloud.remcostoeten.workers.dev"));
  assert.ok(sources.includes("https://skriuw-v2-cloud-preview.remcostoeten.workers.dev"));
  assert.ok(!sources.some((source) => source.includes("*")));
  assert.ok(!sources.includes("http://localhost:8787"));
});

test("the development policy still reaches a local Worker", () => {
  assert.ok(connectSources(tauriConfig.app.security.devCsp).includes("http://localhost:8787"));
});

test("a build for its own Worker adds that origin to the policy", () => {
  const merge = desktopBuildConfig(tauriConfig, " https://sync.example.net/path ");
  assert.ok(connectSources(merge.app?.security.csp ?? "").includes("https://sync.example.net"));
  assert.equal(merge.bundle.createUpdaterArtifacts, false);
});

test("a default or local build keeps the committed policy", () => {
  assert.equal(desktopBuildConfig(tauriConfig, undefined).app, undefined);
  assert.equal(desktopBuildConfig(tauriConfig, "http://localhost:8787").app, undefined);
});
