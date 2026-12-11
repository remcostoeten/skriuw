import { updateState } from "@/features/updates/update-state";
import assert from "node:assert/strict";
import { test, vi } from "vitest";
import {
  checkForUpdate,
  describeUpdateOutcome,
  downloadPercentage,
  installPendingUpdate,
  preparePendingUpdate,
  releaseHighlights,
} from "@/features/updates/updater";

test("update check is unsupported outside the desktop shell", async () => {
  const outcome = await checkForUpdate();
  assert.equal(outcome.status, "unsupported");
  assert.match(describeUpdateOutcome(outcome), /desktop app/);
});

test("installing without a found update asks for a new check", async () => {
  await assert.rejects(
    installPendingUpdate(() => {}),
    /Check for updates again/,
  );
});

test("update outcomes each render a message", () => {
  assert.match(describeUpdateOutcome({ status: "upToDate" }), /latest/);
  assert.match(describeUpdateOutcome({ status: "available", version: "1.2.3" }), /1\.2\.3/);
  assert.equal(describeUpdateOutcome({ status: "error", message: "network down" }), "network down");
});

test("download percentage is unknown until the size is known", () => {
  assert.equal(downloadPercentage({ downloadedBytes: 10, totalBytes: null }), null);
  assert.equal(downloadPercentage({ downloadedBytes: 0, totalBytes: 0 }), null);
  assert.equal(downloadPercentage({ downloadedBytes: 512, totalBytes: 1024 }), 50);
  assert.equal(downloadPercentage({ downloadedBytes: 2048, totalBytes: 1024 }), 100);
});

test("the desktop update becomes ready only after download and installs on restart", async () => {
  const download = Promise.withResolvers<number>();
  const commands: string[] = [];
  vi.stubGlobal("window", {
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: async (command: string) => {
        commands.push(command);
        if (command === "plugin:updater|check") return { rid: 1, version: "0.57.0" };
        if (command === "update_install_method") return "inApp";
        if (command === "plugin:updater|download") return download.promise;
      },
    },
  });
  try {
    const outcomes = await Promise.all([checkForUpdate(), checkForUpdate()]);
    assert.deepEqual(outcomes, [
      { status: "available", version: "0.57.0" },
      { status: "available", version: "0.57.0" },
    ]);
    const preparing = preparePendingUpdate();
    assert.equal(updateState.getSnapshot(), null);
    download.resolve(2);
    await preparing;
    assert.equal(updateState.getSnapshot()?.update.version, "0.57.0");
    assert.deepEqual(commands, [
      "plugin:updater|check",
      "update_install_method",
      "plugin:updater|download",
    ]);

    await updateState.apply();
    assert.deepEqual(commands, [
      "plugin:updater|check",
      "update_install_method",
      "plugin:updater|download",
      "plugin:updater|install",
      "plugin:process|restart",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an install owned by a package manager is not updated in the app", async () => {
  const commands: string[] = [];
  vi.stubGlobal("window", {
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: async (command: string) => {
        commands.push(command);
        if (command === "plugin:updater|check") return { rid: 2, version: "0.58.0" };
        if (command === "update_install_method") return "packageManager";
      },
    },
  });
  try {
    const outcome = await checkForUpdate();
    assert.deepEqual(outcome, { status: "packageManager", version: "0.58.0" });
    assert.match(describeUpdateOutcome(outcome), /0\.58\.0.*cannot replace itself/);
    assert.ok(!commands.includes("plugin:updater|download"));
  } finally {
    vi.unstubAllGlobals();
  }
});

test("release highlights keep change lines without commit prefixes", () => {
  const notes = [
    "## Changes since v2-v0.56.3",
    "",
    "- feat(vim): eliminate keystroke lag",
    "- fix: polish touch targets",
    "- perf(workspace)!: reduce typing latency",
    "- plain change",
  ].join("\n");
  assert.deepEqual(releaseHighlights(notes, 3), [
    "Eliminate keystroke lag",
    "Polish touch targets",
    "Reduce typing latency",
  ]);
  assert.deepEqual(releaseHighlights(""), []);
  assert.deepEqual(releaseHighlights(undefined), []);
});
