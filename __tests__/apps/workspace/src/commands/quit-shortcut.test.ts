import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import {
  QUIT_PRESETS,
  changeQuitHold,
  changeQuitShortcutEnabled,
  findQuitHoldConflict,
  holdWorksWhileTyping,
  quitCombo,
  quitComboError,
  quitHoldEnabled,
  quitHoldKey,
  quitHoldKeyError,
  quitShortcutEnabled,
  storedQuitHoldKey,
  shortcutBindsOnPlatform,
  shortcutDefinition,
  shortcutOverridesFromSettings,
  shortcutShadowedByQuit,
  storedShortcutOverrides,
} from "@/commands/bindings";
import { findShortcutConflict } from "@/commands/shortcut-analysis";
import { shortcutHelpCombos } from "@/commands/help-model";
import { shortcutHint } from "@/commands/hints";

function settingsWith(overrides: unknown): WorkspaceSettings {
  return {
    settingsVersion: 1,
    theme: "system",
    compactSidebar: false,
    showPageIcons: true,
    rememberLastNote: true,
    editorFont: "sans",
    editorLineHeight: "1.6",
    showLineNumbers: false,
    editorPlaceholder: "Start writing",
    shortcutOverrides: overrides,
  };
}

test("quit accepts two and three key chords that hold ctrl or cmd", () => {
  assert.equal(quitComboError("ctrl+q"), null);
  assert.equal(quitComboError("ctrl+shift+w"), null);
  assert.equal(quitComboError("meta+alt+q"), null);
  assert.equal(quitComboError("mod+shift+q"), null);
});

test("quit refuses plain keys, missing ctrl, four keys, sequences and editing chords", () => {
  assert.notEqual(quitComboError("q"), null);
  assert.notEqual(quitComboError("shift+q"), null);
  assert.notEqual(quitComboError("alt+q"), null);
  assert.notEqual(quitComboError("ctrl+alt+shift+q"), null);
  assert.notEqual(quitComboError("g then q"), null);
  assert.notEqual(quitComboError("ctrl+c"), null);
  assert.notEqual(quitComboError("ctrl+shift+z"), null);
});

test("an invalid stored quit combo falls back to the default", () => {
  assert.deepEqual(storedShortcutOverrides(settingsWith({ quitApp: "q" })), {});
  assert.deepEqual(storedShortcutOverrides(settingsWith({ quitApp: "ctrl+q" })), {
    quitApp: "ctrl+q",
  });
});

test("switching quit off unbinds it but keeps the recorded combo", () => {
  const settings = changeQuitShortcutEnabled(settingsWith({ quitApp: "ctrl+q" }), false);
  assert.equal(quitShortcutEnabled(settings), false);
  assert.equal(storedShortcutOverrides(settings).quitApp, "ctrl+q");
  const overrides = shortcutOverridesFromSettings(settings);
  assert.equal(overrides.quitApp, null);
  assert.equal(quitCombo(overrides), null);
  assert.equal(shortcutBindsOnPlatform(shortcutDefinition("quitApp"), overrides, "linux"), false);
  assert.equal(shortcutHint("quitApp", overrides, "linux"), undefined);

  const enabled = shortcutOverridesFromSettings(changeQuitShortcutEnabled(settings, true));
  assert.equal(quitCombo(enabled), "ctrl+q");
});

test("quit shadows another action on the same combo", () => {
  const overrides = shortcutOverridesFromSettings(settingsWith({ quitApp: "mod+w" }));
  const closeTab = shortcutDefinition("closeTab");
  assert.equal(shortcutShadowedByQuit(closeTab, "mod+w", overrides), true);
  assert.equal(shortcutHint("closeTab", overrides, "linux"), undefined);
  assert.deepEqual(shortcutHelpCombos(closeTab, overrides, "linux"), []);
  assert.equal(shortcutShadowedByQuit(shortcutDefinition("quitApp"), "mod+w", overrides), false);
});

test("no action can take the live quit combo, but a switched-off one is free", () => {
  const live = shortcutOverridesFromSettings(settingsWith({}));
  assert.equal(findShortcutConflict(live, "createNote", "mod+shift+q")?.actionId, "quitApp");

  const off = shortcutOverridesFromSettings(changeQuitShortcutEnabled(settingsWith({}), false));
  assert.equal(findShortcutConflict(off, "createNote", "mod+shift+q"), null);
});

test("every quit preset is a valid quit combo", () => {
  for (const preset of QUIT_PRESETS) {
    assert.equal(quitComboError(preset), null);
  }
});

test("ctrl+w as quit takes close tab's keys", () => {
  const overrides = shortcutOverridesFromSettings(settingsWith({}));
  assert.equal(findShortcutConflict(overrides, "quitApp", "mod+w")?.actionId, "closeTab");
  assert.equal(findShortcutConflict(overrides, "quitApp", "mod+q"), null);
});

test("hold to quit is off by default with q as its key", () => {
  const settings = settingsWith({});
  assert.equal(quitHoldEnabled(settings), false);
  assert.equal(storedQuitHoldKey(settings), "q");
  assert.equal(quitHoldKey(settings), null);
  const on = changeQuitHold(settings, { enabled: true });
  assert.equal(quitHoldKey(on), "q");
  assert.equal(quitHoldKey(changeQuitHold(on, { key: "ctrl+k" })), "ctrl+k");
});

test("an invalid stored hold key falls back to q", () => {
  const settings = changeQuitHold(settingsWith({}), { enabled: true, key: "g then q" });
  assert.equal(quitHoldKey(settings), "q");
  assert.notEqual(quitHoldKeyError("ctrl+c"), null);
  assert.equal(quitHoldKeyError("q"), null);
});

test("a live hold key blocks other actions and a taken key blocks the hold", () => {
  const overrides = shortcutOverridesFromSettings(settingsWith({}));
  assert.equal(findShortcutConflict(overrides, "createNote", "q", "q")?.slot, "hold");
  assert.equal(findShortcutConflict(overrides, "createNote", "q", null), null);
  assert.equal(findQuitHoldConflict(overrides, "mod+w")?.actionId, "closeTab");
  assert.equal(findQuitHoldConflict(overrides, "mod+shift+q")?.actionId, "quitApp");
  assert.equal(findQuitHoldConflict(overrides, "q"), null);
});

test("only a hold key holding ctrl or cmd arms while typing", () => {
  assert.equal(holdWorksWhileTyping("q"), false);
  assert.equal(holdWorksWhileTyping("shift+q"), false);
  assert.equal(holdWorksWhileTyping("ctrl+q"), true);
  assert.equal(holdWorksWhileTyping("meta+q"), true);
});
