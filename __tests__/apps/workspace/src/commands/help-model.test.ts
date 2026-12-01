import assert from "node:assert/strict";
import { test } from "vitest";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";
import type { ShortcutDefinition } from "@/commands/definitions";
import {
  shortcutHelpGroups,
  shortcutHelpMatches,
  shortcutHelpRow,
  shortcutHelpRowCount,
  shortcutWhenLabel,
} from "@/commands/help-model";

function definition(id: string): ShortcutDefinition {
  const found = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
  assert.ok(found, `${id} has no definition`);
  return found;
}

function rowFor(id: string, platform: "mac" | "windows" | "linux" = "linux") {
  const row = shortcutHelpRow(definition(id), {}, platform);
  assert.ok(row, `${id} produced no row`);
  return row;
}

test("groups follow definition order, none is empty, and each row appears once", () => {
  const groups = shortcutHelpGroups({ overrides: {}, platform: "linux" });
  const names = groups.map((group) => group.group);
  const definitionOrder = [...new Set(SHORTCUT_DEFINITIONS.map((entry) => entry.group))];
  assert.deepEqual(
    names,
    definitionOrder.filter((group) => names.includes(group)),
  );
  assert.ok(groups.every((group) => group.rows.length > 0));
  const ids = groups.flatMap((group) => group.rows.map((row) => row.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(shortcutHelpRowCount(groups), ids.length);
  assert.ok(ids.includes("createNote"));
  assert.ok(ids.includes("goToDocumentStart"));
});

test("rows render the effective combo, not the default, when the user rebinds", () => {
  const groups = shortcutHelpGroups({
    overrides: { createNote: "mod+alt+n" },
    platform: "linux",
    query: "new note",
  });
  const row = groups.flatMap((group) => group.rows).find((entry) => entry.id === "createNote");
  assert.ok(row);
  assert.deepEqual(
    row.combos.map((combo) => combo.keys),
    ["mod+alt+n"],
  );
  assert.deepEqual(row.combos[0]?.steps, ["Alt+Ctrl+N"]);
});

test("a definition with an alternate lists both bindings", () => {
  const row = rowFor("findAndReplaceInNote");
  assert.deepEqual(
    row.combos.map((combo) => combo.keys),
    ["mod+h", "mod+alt+f"],
  );
  assert.deepEqual(
    row.combos.map((combo) => combo.sequence),
    [false, false],
  );
});

test("the trash sequence alternate keeps one display step per key", () => {
  const row = rowFor("goToTrash");
  const sequence = row.combos.find((combo) => combo.sequence);
  assert.ok(sequence);
  assert.equal(sequence.keys, "g then t then 6");
  assert.deepEqual(sequence.steps, ["G", "T", "6"]);
  const chord = row.combos.find((combo) => !combo.sequence);
  assert.ok(chord);
  assert.equal(chord.steps.length, 1);
});

test("bindings that do not bind on this platform are dropped", () => {
  assert.equal(shortcutHelpRow(definition("goToDocumentStart"), {}, "mac"), null);
  assert.ok(shortcutHelpRow(definition("goToDocumentStart"), {}, "windows"));
  assert.ok(
    shortcutHelpRow(
      definition("goToDocumentStart"),
      { goToDocumentStart: "mod+alt+arrowup" },
      "mac",
    ),
  );
  const macGroups = shortcutHelpGroups({ overrides: {}, platform: "mac" });
  assert.equal(
    macGroups.flatMap((group) => group.rows).some((row) => row.id === "goToDocumentEnd"),
    false,
  );
});

test("the when column is derived from scopes, guards, and editor binding", () => {
  assert.equal(shortcutWhenLabel(definition("jumpToLine")), "In the editor");
  assert.equal(shortcutWhenLabel(definition("focusPaneRight")), "Split view");
  assert.equal(shortcutWhenLabel(definition("openTab3")), "Tabs open");
  assert.equal(shortcutWhenLabel(definition("findInNote")), "Notes view · Editor focused");
  assert.equal(shortcutWhenLabel(definition("createTag")), "Tags view");
  assert.equal(
    shortcutWhenLabel(definition("trashCurrentNote")),
    "Notes view · Not while typing · Outside the sidebar tree",
  );
  assert.equal(shortcutWhenLabel(definition("toggleSidebar")), "Notes or database view");
  assert.equal(shortcutWhenLabel(definition("toggleCommandPalette")), undefined);
  assert.equal(shortcutWhenLabel(definition("showShortcutHelp")), undefined);
});

test("a plain-key binding that cannot fire while typing says so", () => {
  const plainKey: ShortcutDefinition = {
    id: "createNote",
    keys: "r",
    label: "Rename",
    group: "Workspace",
  };
  assert.equal(shortcutWhenLabel(plainKey), "Not while typing");
});

test("the filter matches labels, combos, groups, and when copy", () => {
  const row = rowFor("toggleCommandPalette");
  assert.equal(shortcutHelpMatches("General", row, ""), true);
  assert.equal(shortcutHelpMatches("General", row, "  "), true);
  assert.equal(shortcutHelpMatches("General", row, "PALETTE"), true);
  assert.equal(shortcutHelpMatches("General", row, "mod+k"), true);
  assert.equal(shortcutHelpMatches("General", row, "modk"), true);
  assert.equal(shortcutHelpMatches("General", row, "Ctrl+K"), true);
  assert.equal(shortcutHelpMatches("General", row, "general"), true);
  assert.equal(shortcutHelpMatches("General", row, "duplicate"), false);
  assert.equal(shortcutHelpMatches("Editor", rowFor("jumpToLine"), "in the editor"), true);
});

test("the filter accepts common spellings of a key name", () => {
  function groups(query: string) {
    return shortcutHelpGroups({ overrides: {}, platform: "linux", query })
      .flatMap((group) => group.rows)
      .map((row) => row.id);
  }
  for (const query of ["pgup", "page up", "pageup", "ctrl shift pgup"]) {
    assert.ok(groups(query).includes("moveTabLeft"), `${query} found nothing`);
  }
  assert.ok(groups("pgdn").includes("moveTabRight"));
  assert.ok(groups("cmd+k").includes("toggleCommandPalette"));
  assert.equal(groups("pgup").includes("moveTabRight"), false);
});

test("filtering drops emptied groups and keeps matching rows only", () => {
  const groups = shortcutHelpGroups({
    overrides: {},
    platform: "linux",
    query: "tab",
  });
  assert.ok(groups.length > 0);
  assert.equal(
    groups.every((group) => group.rows.length > 0),
    true,
  );
  assert.equal(
    groups.flatMap((group) => group.rows).some((row) => row.id === "zoomIn"),
    false,
  );
  assert.equal(
    shortcutHelpRowCount(
      shortcutHelpGroups({ overrides: {}, platform: "linux", query: "no such key" }),
    ),
    0,
  );
});

test("the journal steps and go-to-date appear in the cheat sheet under Journal", () => {
  const groups = shortcutHelpGroups({ overrides: {}, platform: "linux" });
  const journal = groups.find((group) => group.group === "Journal");
  assert.ok(journal);
  const ids = journal.rows.map((row) => row.id);
  for (const id of [
    "journalPreviousWeek",
    "journalNextWeek",
    "journalPreviousMonth",
    "journalNextMonth",
    "journalPreviousYear",
    "journalNextYear",
    "journalGoToDate",
  ]) {
    assert.ok(ids.includes(id), `${id} missing from the Journal group`);
  }
  const rebound = shortcutHelpGroups({
    overrides: { journalNextMonth: "alt+shift+m" },
    platform: "linux",
    query: "next month",
  })
    .flatMap((group) => group.rows)
    .find((row) => row.id === "journalNextMonth");
  assert.deepEqual(
    rebound?.combos.map((combo) => combo.keys),
    ["alt+shift+m"],
  );
});
