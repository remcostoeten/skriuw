import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import { shortcutDefinition, storedShortcutOverrides } from "@/commands/bindings";
import {
  SHORTCUT_ROUTES,
  changeShortcutCondition,
  comboCanFireWhileTyping,
  shortcutConditionLabel,
  shortcutConditionsFromSettings,
  shortcutDefaultRoutes,
  shortcutRouteGate,
  shortcutRoutes,
  shortcutWorksWhileTyping,
} from "@/commands/shortcut-conditions";

function settingsWith(extra: Record<string, unknown>): WorkspaceSettings {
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
    ...extra,
  };
}

test("default routes follow the definition's scopes", () => {
  assert.deepEqual(shortcutDefaultRoutes(shortcutDefinition("journalToday")), [
    "journal",
    "calendar",
  ]);
  assert.deepEqual(shortcutDefaultRoutes(shortcutDefinition("collapseAllFolders")), ["notes"]);
  assert.deepEqual(shortcutDefaultRoutes(shortcutDefinition("togglePinNote")), SHORTCUT_ROUTES);
  assert.deepEqual(shortcutDefaultRoutes(shortcutDefinition("drawEraser")), SHORTCUT_ROUTES);
});

test("a route condition narrows a window binding and gates it per route", () => {
  const pin = shortcutDefinition("togglePinNote");
  const conditions = { togglePinNote: { routes: ["notes", "media"] as const } };
  assert.deepEqual(shortcutRoutes(pin, conditions), ["notes", "media"]);
  const silentOn = shortcutRouteGate(pin, conditions);
  assert.ok(silentOn);
  assert.equal(silentOn("notes"), false);
  assert.equal(silentOn("journal"), true);
  assert.equal(shortcutRouteGate(pin, {}), null);
});

test("editor surface bindings ignore user conditions", () => {
  const eraser = shortcutDefinition("drawEraser");
  const conditions = { drawEraser: { routes: ["notes"] as const } };
  assert.deepEqual(shortcutRoutes(eraser, conditions), SHORTCUT_ROUTES);
  assert.equal(shortcutRouteGate(eraser, conditions), null);
  assert.equal(shortcutConditionLabel(eraser, conditions, "e"), "While drawing");
});

test("plain keys never fire while typing, whatever the condition says", () => {
  const pin = shortcutDefinition("togglePinNote");
  assert.equal(comboCanFireWhileTyping("mod+p"), true);
  assert.equal(comboCanFireWhileTyping("p"), false);
  assert.equal(comboCanFireWhileTyping("g then t"), false);
  assert.equal(shortcutWorksWhileTyping(pin, {}, "mod+p"), true);
  assert.equal(
    shortcutWorksWhileTyping(pin, { togglePinNote: { whileTyping: false } }, "mod+p"),
    false,
  );
  assert.equal(shortcutWorksWhileTyping(pin, { togglePinNote: { whileTyping: true } }, "p"), false);
});

test("conditions round-trip through settings and drop what equals the default", () => {
  const pin = shortcutDefinition("togglePinNote");
  const narrowed = changeShortcutCondition(settingsWith({}), pin, {
    routes: ["journal", "notes"],
    whileTyping: true,
  });
  assert.deepEqual(narrowed["shortcutConditions"], {
    togglePinNote: { routes: ["notes", "journal"] },
  });
  assert.deepEqual(shortcutConditionsFromSettings(narrowed), {
    togglePinNote: { routes: ["notes", "journal"] },
  });
  const widened = changeShortcutCondition(narrowed, pin, { routes: SHORTCUT_ROUTES });
  assert.deepEqual(widened["shortcutConditions"], {});
  const parsed = shortcutConditionsFromSettings(
    settingsWith({
      shortcutConditions: { togglePinNote: { routes: ["nowhere", "notes"] }, unknownAction: {} },
    }),
  );
  assert.deepEqual(parsed, { togglePinNote: { routes: ["notes"] } });
});

test("a stored null unbinds an action, but never Quit", () => {
  const overrides = storedShortcutOverrides(
    settingsWith({ shortcutOverrides: { togglePinNote: null, quitApp: null } }),
  );
  assert.deepEqual(overrides, { togglePinNote: null });
});
