import assert from "node:assert/strict";
import { test } from "vitest";
import { activeShortcutScopes, shortcutDefinitionsForState } from "@/commands/workspace-shortcuts";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";

test("suspended shortcuts retain only the explicitly active binding", () => {
  assert.deepEqual(shortcutDefinitionsForState(true), []);
  assert.deepEqual(
    shortcutDefinitionsForState(true, "openSettings").map((definition) => definition.id),
    ["openSettings"],
  );
  assert.deepEqual(
    shortcutDefinitionsForState(false),
    SHORTCUT_DEFINITIONS.filter((definition) => !definition.boundInEditor),
  );
});

test("the tabs scope needs the notes route and the tabbed workspace switched on", () => {
  assert.deepEqual(activeShortcutScopes("notes", false, true, false), [
    "notes-route",
    "sidebar-route",
    "tabs",
  ]);
  assert.deepEqual(activeShortcutScopes("notes", false, false, false), [
    "notes-route",
    "sidebar-route",
  ]);
  assert.deepEqual(activeShortcutScopes("notes", true, true, false), [
    "notes-route",
    "sidebar-route",
    "note-focus",
    "tabs",
  ]);
  assert.deepEqual(activeShortcutScopes("tags", false, true, true), ["tags-route"]);
  assert.deepEqual(activeShortcutScopes("trash", false, true, true), []);
});

test("the journal scope follows the journal route and nothing else", () => {
  assert.deepEqual(activeShortcutScopes("journal", false, true, true), [
    "sidebar-route",
    "journal",
  ]);
  assert.deepEqual(activeShortcutScopes("people", false, false, false), []);
});

test("the media scope follows the media route and holds the view and add keys", () => {
  assert.deepEqual(activeShortcutScopes("media", false, true, true), ["media"]);
  assert.deepEqual(
    SHORTCUT_DEFINITIONS.filter((definition) => definition.scopes === "media").map(
      ({ id, keys }) => [id, keys],
    ),
    [
      ["mediaViewWall", "1"],
      ["mediaViewDesk", "2"],
      ["mediaViewContext", "3"],
      ["mediaAdd", "a"],
    ],
  );
});

test("the split scope needs the notes route and a second pane", () => {
  assert.deepEqual(activeShortcutScopes("notes", false, false, true), [
    "notes-route",
    "sidebar-route",
    "split",
  ]);
  assert.deepEqual(activeShortcutScopes("notes", false, true, true), [
    "notes-route",
    "sidebar-route",
    "tabs",
    "split",
  ]);
  assert.deepEqual(activeShortcutScopes("people", false, true, true), []);
});
