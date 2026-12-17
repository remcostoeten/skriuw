import assert from "node:assert/strict";
import { test } from "vitest";
import { activeShortcutScopes } from "@/commands/shortcut-scopes";
import { shortcutDefinitionsForState } from "@/commands/workspace-shortcuts";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";
import { notePress, sequenceKeyPending } from "@/commands/sequence-pending";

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
  assert.deepEqual(activeShortcutScopes("journal", false, true, true), ["journal"]);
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

test("the calendar scope keeps the journal keys", () => {
  assert.deepEqual(activeShortcutScopes("calendar", false, false, false), [
    "sidebar-route",
    "calendar",
    "journal",
  ]);
  assert.deepEqual(
    SHORTCUT_DEFINITIONS.filter((definition) => definition.scopes === "calendar").map(
      ({ id, keys }) => [id, keys],
    ),
    [
      ["calendarDayView", "d"],
      ["calendarWeekView", "w"],
      ["calendarMonthView", "m"],
      ["calendarAgendaView", "s"],
    ],
  );
});

test("a plain m that ends g then m is reported as a pending sequence", () => {
  const plain = { altKey: false, ctrlKey: false, metaKey: false };
  notePress({ ...plain, key: "g" }, 1_000);
  notePress({ ...plain, key: "m" }, 1_300);
  assert.equal(sequenceKeyPending(), true);
  notePress({ ...plain, key: "m" }, 1_500);
  assert.equal(sequenceKeyPending(), false);
  notePress({ ...plain, key: "g" }, 2_000);
  notePress({ ...plain, key: "m" }, 3_500);
  assert.equal(sequenceKeyPending(), false);
  notePress({ ...plain, key: "g" }, 4_000);
  notePress({ ...plain, key: "Enter" }, 4_100);
  assert.equal(sequenceKeyPending(), false);
  notePress({ ...plain, key: "g", ctrlKey: true }, 5_000);
  notePress({ ...plain, key: "m" }, 5_100);
  assert.equal(sequenceKeyPending(), false);
});
