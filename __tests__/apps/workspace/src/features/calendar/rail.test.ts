import assert from "node:assert/strict";
import { test } from "vitest";
import { RAIL_ITEMS, railItemActive, railItemFor } from "@/commands/rail-items";
import { effectiveShortcutKeys } from "@/commands/bindings";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";

test("the rail shows Journal when the setting is off", () => {
  assert.deepEqual(
    RAIL_ITEMS.map((item) => railItemFor(item, false).label),
    ["Notes", "Journal", "Tasks", "Tags", "People", "Trash"],
  );
  const journal = RAIL_ITEMS.find((item) => item.actionId === "goToJournal")!;
  assert.deepEqual(railItemFor(journal, true), {
    ...journal,
    route: "calendar",
    label: "Calendar",
  });
});

test("two rail items never both claim aria-current", () => {
  for (const calendar of [false, true]) {
    for (const route of [
      "notes",
      "journal",
      "calendar",
      "tasks",
      "tags",
      "people",
      "trash",
    ] as const) {
      const active = RAIL_ITEMS.filter((item) =>
        railItemActive(railItemFor(item, calendar), route),
      );
      assert.ok(active.length <= 1, `${route} ${calendar}`);
    }
  }
  const journal = RAIL_ITEMS.find((item) => item.actionId === "goToJournal")!;
  assert.equal(railItemActive(railItemFor(journal, true), "journal"), true);
  assert.equal(railItemActive(railItemFor(journal, false), "calendar"), false);
});

test("goToJournal override survives", () => {
  const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "goToJournal")!;
  assert.equal(effectiveShortcutKeys(definition, { goToJournal: "mod+alt+j" }), "mod+alt+j");
  assert.equal(effectiveShortcutKeys(definition, {}), "mod+shift+2");
});
