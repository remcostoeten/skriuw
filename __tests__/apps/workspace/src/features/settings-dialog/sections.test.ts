import assert from "node:assert/strict";
import { test } from "vitest";
import {
  SECTIONS,
  availableSettingsSections,
  groupSettingsSections,
} from "@/features/settings-dialog/sections";
import {
  filterSettingsSections,
  settingsSearchSnippet,
} from "@/features/settings-dialog/navigation";

test("the sidebar splits into everyday preferences and account, safety, and data", () => {
  const groups = groupSettingsSections(availableSettingsSections(true, false, ""));
  assert.deepEqual(
    groups.top.map((section) => section.id),
    ["appearance", "editor", "ai", "dictation", "agents", "shortcuts", "media"],
  );
  assert.deepEqual(
    groups.bottom.map((section) => section.id),
    ["account", "lock", "data", "about"],
  );
});

test("grouping preserves the flat order used by keyboard navigation", () => {
  const sections = availableSettingsSections(true, false, "");
  const groups = groupSettingsSections(sections);
  assert.deepEqual(
    [...groups.top, ...groups.bottom].map((section) => section.id),
    sections.map((section) => section.id),
  );
});

test("AI and desktop-only sections are gated by setting and runtime", () => {
  function ids(aiEnabled: boolean, browserRuntime: boolean) {
    return availableSettingsSections(aiEnabled, browserRuntime, "").map((section) => section.id);
  }
  assert.equal(ids(false, false).includes("ai"), false);
  assert.equal(ids(true, false).includes("ai"), true);
  assert.equal(ids(true, false).includes("media"), true);
  assert.equal(ids(false, false).includes("agents"), true);
  assert.equal(ids(true, true).includes("agents"), false);
  assert.equal(
    ids(true, true).includes("ai"),
    false,
    "AI has no browser implementation: neither Ollama nor a provider key store",
  );
  assert.equal(ids(true, true).includes("media"), false);
  for (const section of SECTIONS) {
    if (section.id === "ai" || section.id === "media") {
      assert.ok(
        "desktopOnly" in section && section.desktopOnly,
        `${section.id} must declare its runtime requirement on the section`,
      );
    }
  }
});

test("the keyboard shortcuts section is hidden on a touch screen", () => {
  function ids(coarsePointer: boolean) {
    return availableSettingsSections(true, false, "", coarsePointer).map((section) => section.id);
  }
  assert.equal(ids(false).includes("shortcuts"), true);
  assert.equal(ids(true).includes("shortcuts"), false);
  assert.equal(ids(true).includes("editor"), true);
});

test("the stored empty-note prompt is searchable alongside the static terms", () => {
  const sections = availableSettingsSections(false, false, "Vandaag schrijf ik");
  assert.deepEqual(
    filterSettingsSections(sections, "vandaag schrijf").map((section) => section.id),
    ["editor"],
  );
  assert.deepEqual(
    filterSettingsSections(sections, "placeholder").map((section) => section.id),
    ["editor"],
  );
  assert.deepEqual(
    filterSettingsSections(availableSettingsSections(false, false, "Start writing..."), "vandaag"),
    [],
  );
});

test("row descriptions find their section, not only the curated keywords", () => {
  const sections = availableSettingsSections(true, false, "");
  assert.deepEqual(
    filterSettingsSections(sections, "no note references").map((section) => section.id),
    ["media"],
  );
  assert.deepEqual(
    filterSettingsSections(sections, "typewriter scrolling").map((section) => section.id),
    ["editor", "shortcuts"],
  );
  assert.deepEqual(
    filterSettingsSections(sections, "auto-lock delay").map((section) => section.id),
    ["lock"],
  );
});

test("a search snippet names the row that matched", () => {
  const media = availableSettingsSections(true, false, "").find(
    (section) => section.id === "media",
  );
  assert.ok(media);
  assert.equal(
    settingsSearchSnippet(media, "no note references"),
    "Deletes every image that no note references. This cannot be undone.",
  );
  assert.equal(settingsSearchSnippet(media, "pictures"), undefined);
});

test("settings search finds media actions through their explanatory warning", () => {
  const sections = availableSettingsSections(false, false, "");
  assert.ok(
    filterSettingsSections(sections, "no note references").some(
      (section) => section.id === "media",
    ),
  );
  assert.ok(
    filterSettingsSections(sections, "CANNOT be UNDONE").some((section) => section.id === "media"),
  );
  assert.equal(
    filterSettingsSections(availableSettingsSections(false, true, ""), "no note references").some(
      (section) => section.id === "media",
    ),
    false,
  );
});

test("settings search includes descriptive paragraphs across sections", () => {
  const sections = availableSettingsSections(true, false, "");
  for (const [query, id] of [
    ["tighter spacing", "appearance"],
    ["before a note has content", "editor"],
    ["Pinned locked journal", "data"],
    ["without typing clicking scrolling", "lock"],
    ["local workspace works without an account", "account"],
    ["open pull requests", "about"],
    ["own copy", "ai"],
    ["discard the lock key", "shortcuts"],
  ]) {
    assert.ok(
      filterSettingsSections(sections, query).some((section) => section.id === id),
      `${id} should match its explanatory text: ${query}`,
    );
  }
});
