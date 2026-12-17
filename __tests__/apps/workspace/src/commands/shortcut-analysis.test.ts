import assert from "node:assert/strict";
import { test } from "vitest";
import {
  analyzeShortcutUsage,
  findShortcutConflict,
  shortcutsUsingCombo,
} from "@/commands/shortcut-analysis";

test("narrowing where a shortcut fires clears a conflict", () => {
  assert.equal(findShortcutConflict({}, "collapseAllFolders", "mod+p")?.actionId, "togglePinNote");
  assert.equal(
    findShortcutConflict({}, "collapseAllFolders", "mod+p", null, {
      togglePinNote: { routes: ["journal"] },
    }),
    null,
  );
});

test("an unbound action no longer owns its combo", () => {
  assert.equal(findShortcutConflict({ togglePinNote: null }, "collapseAllFolders", "mod+p"), null);
});

test("usage analysis classifies every shared combo", () => {
  const usage = analyzeShortcutUsage({ collapseAllFolders: "e", toggleSidebar: "mod+p" }, {});
  const folders = usage.get("collapseAllFolders") ?? [];
  assert.deepEqual(
    folders.map((entry) => [entry.actionId, entry.overlap]),
    [["drawEraser", "layered"]],
  );
  const sidebar = usage.get("toggleSidebar") ?? [];
  assert.deepEqual(
    sidebar.map((entry) => [entry.actionId, entry.overlap]),
    [["togglePinNote", "conflict"]],
  );
  assert.ok((usage.get("togglePinNote") ?? []).some((entry) => entry.actionId === "toggleSidebar"));
});

test("a chord that starts another shortcut's sequence is flagged", () => {
  const usage = analyzeShortcutUsage({ toggleSidebar: "g" }, {});
  const sidebar = usage.get("toggleSidebar") ?? [];
  assert.ok(sidebar.some((entry) => entry.actionId === "goToTrash" && entry.overlap === "prefix"));
  assert.ok(
    (usage.get("goToTrash") ?? []).some(
      (entry) => entry.actionId === "toggleSidebar" && entry.overlap === "prefix",
    ),
  );
});

test("finding by keys includes sequences that start with the chord", () => {
  const ids = shortcutsUsingCombo({}, "g");
  assert.ok(ids.has("goToTrash"));
  assert.ok(shortcutsUsingCombo({}, "mod+p").has("togglePinNote"));
});
