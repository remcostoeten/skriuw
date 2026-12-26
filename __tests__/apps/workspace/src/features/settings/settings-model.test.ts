import assert from "node:assert/strict";
import { test, vi } from "vitest";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import {
  DEFAULT_WORKSPACE_SETTINGS,
  changedPreferenceCount,
  settingDiffersFromDefault,
  changeSetting,
  changeShortcutOverride,
  projectSettings,
  resetShortcutOverride,
  resetShortcutOverrides,
  opensLinksInApp,
  paletteDensity,
  paletteSize,
  remoteImportImages,
  showsToasts,
  usesAnimatedIcons,
  usesBlockDragHandle,
  usesFacehashAvatar,
  vimCursorBlinks,
  vimCursorStyle,
  usesVimMode,
  showsEditorLineNumbers,
  usesTypewriterScrolling,
  dimsFocusParagraphs,
} from "@/features/settings/settings-model";

function extendedSettings(): WorkspaceSettings {
  return {
    ...DEFAULT_WORKSPACE_SETTINGS,
    futureSetting: { nested: ["kept", 3] },
    shortcutOverrides: {
      createNote: "mod+alt+n",
      futureAction: "mod+shift+u",
      futureShape: { enabled: true },
    },
  };
}

test("default settings project every editable field", () => {
  assert.deepEqual(projectSettings(DEFAULT_WORKSPACE_SETTINGS), {
    theme: "midnight",
    compactSidebar: false,
    showTreeGuides: false,
    animatedIcons: true,
    rememberLastNote: true,
    editorFont: "inter",
    editorLineHeight: "comfortable",
    editorPlaceholder: "Start writing...",
    editorDefaultRawMode: false,
    blockDragHandle: true,
    editorLineNumbers: false,
    calendarPreview: false,
    showLineNumbers: true,
    vimMode: false,
    vimCursorStyle: "block",
    vimCursorBlink: false,
    typewriterScrolling: false,
    focusDimParagraphs: false,
    openNotesInTabs: false,
    showToasts: true,
    openLinksInApp: false,
    aiEnabled: false,
    autoLockMinutes: 5,
    lockOnBlur: false,
    paletteDensity: "normal",
    paletteSize: "default",
    remoteImportImages: "ask",
    facehashAvatar: true,
    language: "system",
  });
});

test("Vim mode stays off unless the persisted preference is explicitly true", () => {
  assert.equal(usesVimMode(DEFAULT_WORKSPACE_SETTINGS), false);
  assert.equal(usesVimMode({ ...DEFAULT_WORKSPACE_SETTINGS, vimMode: true }), true);
  assert.equal(usesVimMode({ ...DEFAULT_WORKSPACE_SETTINGS, vimMode: "yes" }), false);
  const { vimMode: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(projectSettings(withoutField as WorkspaceSettings).vimMode, false);
});

test("Vim mode stays off on a touch screen while the stored choice is kept", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
  try {
    const settings = { ...DEFAULT_WORKSPACE_SETTINGS, vimMode: true };
    assert.equal(usesVimMode(settings), false);
    assert.equal(projectSettings(settings).vimMode, true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("typewriter scrolling and focus dimming stay off unless explicitly true", () => {
  assert.equal(usesTypewriterScrolling(DEFAULT_WORKSPACE_SETTINGS), false);
  assert.equal(dimsFocusParagraphs(DEFAULT_WORKSPACE_SETTINGS), false);
  const {
    typewriterScrolling: _typewriter,
    focusDimParagraphs: _dim,
    ...legacy
  } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(usesTypewriterScrolling(legacy as WorkspaceSettings), false);
  assert.equal(dimsFocusParagraphs(legacy as WorkspaceSettings), false);
  assert.equal(
    usesTypewriterScrolling({ ...DEFAULT_WORKSPACE_SETTINGS, typewriterScrolling: "on" }),
    false,
  );
  const enabled = projectSettings({
    ...DEFAULT_WORKSPACE_SETTINGS,
    typewriterScrolling: true,
    focusDimParagraphs: true,
  });
  assert.equal(enabled.typewriterScrolling, true);
  assert.equal(enabled.focusDimParagraphs, true);
});

test("rendered editor line numbers stay off unless explicitly true", () => {
  assert.equal(showsEditorLineNumbers(DEFAULT_WORKSPACE_SETTINGS), false);
  assert.equal(
    showsEditorLineNumbers({ ...DEFAULT_WORKSPACE_SETTINGS, editorLineNumbers: "on" }),
    false,
  );
  const enabled = projectSettings({ ...DEFAULT_WORKSPACE_SETTINGS, editorLineNumbers: true });
  assert.equal(enabled.editorLineNumbers, true);
  assert.equal(enabled.showLineNumbers, true);
});

test("Vim cursor preferences are neutral, solid, and validated", () => {
  assert.equal(vimCursorStyle(DEFAULT_WORKSPACE_SETTINGS), "block");
  assert.equal(vimCursorBlinks(DEFAULT_WORKSPACE_SETTINGS), false);
  assert.equal(
    vimCursorStyle({ ...DEFAULT_WORKSPACE_SETTINGS, vimCursorStyle: "underline" }),
    "underline",
  );
  assert.equal(
    vimCursorStyle({ ...DEFAULT_WORKSPACE_SETTINGS, vimCursorStyle: "future-shape" }),
    "block",
  );
  assert.equal(vimCursorBlinks({ ...DEFAULT_WORKSPACE_SETTINGS, vimCursorBlink: true }), true);
});

test("palette size defaults to default and ignores unknown values", () => {
  assert.equal(paletteSize(DEFAULT_WORKSPACE_SETTINGS), "default");
  assert.equal(paletteSize({ ...DEFAULT_WORKSPACE_SETTINGS, paletteSize: "large" }), "large");
  assert.equal(paletteSize({ ...DEFAULT_WORKSPACE_SETTINGS, paletteSize: "huge" }), "default");
});

test("palette density defaults to normal and ignores unknown values", () => {
  assert.equal(paletteDensity(DEFAULT_WORKSPACE_SETTINGS), "normal");
  const { paletteDensity: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(paletteDensity(withoutField as WorkspaceSettings), "normal");
  assert.equal(
    paletteDensity({ ...DEFAULT_WORKSPACE_SETTINGS, paletteDensity: "compact" }),
    "compact",
  );
  assert.equal(
    paletteDensity({ ...DEFAULT_WORKSPACE_SETTINGS, paletteDensity: "roomy" }),
    "normal",
  );
});

test("remote import images ask until a choice is saved and ignore unknown values", () => {
  const { remoteImportImages: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(remoteImportImages(withoutField as WorkspaceSettings), "ask");
  assert.equal(
    remoteImportImages({ ...DEFAULT_WORKSPACE_SETTINGS, remoteImportImages: "download" }),
    "download",
  );
  assert.equal(
    remoteImportImages({ ...DEFAULT_WORKSPACE_SETTINGS, remoteImportImages: "always" }),
    "ask",
  );
});

test("AI stays disabled unless the persisted preference is explicitly true", () => {
  assert.equal(projectSettings(DEFAULT_WORKSPACE_SETTINGS).aiEnabled, false);
  assert.equal(projectSettings({ ...DEFAULT_WORKSPACE_SETTINGS, aiEnabled: true }).aiEnabled, true);
  const { aiEnabled: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(projectSettings(withoutField as WorkspaceSettings).aiEnabled, false);
});

test("animated icons stay enabled unless the setting is explicitly false", () => {
  assert.equal(usesAnimatedIcons(DEFAULT_WORKSPACE_SETTINGS), true);
  assert.equal(usesAnimatedIcons({ ...DEFAULT_WORKSPACE_SETTINGS, animatedIcons: false }), false);
  const { animatedIcons: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(usesAnimatedIcons(withoutField as WorkspaceSettings), true);
});

test("the Facehash avatar stays enabled unless the setting is explicitly false", () => {
  assert.equal(usesFacehashAvatar(DEFAULT_WORKSPACE_SETTINGS), true);
  assert.equal(usesFacehashAvatar({ ...DEFAULT_WORKSPACE_SETTINGS, facehashAvatar: false }), false);
  const { facehashAvatar: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(usesFacehashAvatar(withoutField as WorkspaceSettings), true);
  assert.equal(
    changeSetting(DEFAULT_WORKSPACE_SETTINGS, "facehashAvatar", false).facehashAvatar,
    false,
  );
});

test("toasts stay enabled unless the setting is explicitly false", () => {
  assert.equal(showsToasts(DEFAULT_WORKSPACE_SETTINGS), true);
  assert.equal(showsToasts({ ...DEFAULT_WORKSPACE_SETTINGS, showToasts: false }), false);
  const { showToasts: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(showsToasts(withoutField as WorkspaceSettings), true);
});

test("the block gutter stays enabled unless the setting is explicitly false", () => {
  assert.equal(usesBlockDragHandle(DEFAULT_WORKSPACE_SETTINGS), true);
  assert.equal(
    usesBlockDragHandle({ ...DEFAULT_WORKSPACE_SETTINGS, blockDragHandle: false }),
    false,
  );
  const { blockDragHandle: _absent, ...withoutField } = DEFAULT_WORKSPACE_SETTINGS;
  assert.equal(usesBlockDragHandle(withoutField as WorkspaceSettings), true);
  assert.equal(usesBlockDragHandle({ ...DEFAULT_WORKSPACE_SETTINGS, blockDragHandle: "no" }), true);
});

test("unsupported identifiers project to defaults without changing the document", () => {
  const settings = {
    ...extendedSettings(),
    theme: "future-theme",
    editorFont: "future-font",
    editorLineHeight: "future-spacing",
  };
  const projected = projectSettings(settings);
  assert.equal(projected.theme, "midnight");
  assert.equal(projected.editorFont, "inter");
  assert.equal(projected.editorLineHeight, "comfortable");
  assert.equal(settings.theme, "future-theme");
});

test("changed-field documents preserve version and unknown fields", () => {
  const settings = extendedSettings();
  const changed = changeSetting(settings, "compactSidebar", true);
  assert.equal(changed.compactSidebar, true);
  assert.equal(changed.settingsVersion, 1);
  assert.deepEqual(changed.futureSetting, settings.futureSetting);
  assert.deepEqual(changed.shortcutOverrides, settings.shortcutOverrides);

  const gutterOff = changeSetting(settings, "blockDragHandle", false);
  assert.equal(projectSettings(gutterOff).blockDragHandle, false);
  assert.equal(projectSettings(settings).blockDragHandle, true);
});

test("shortcut changes preserve unknown top-level and nested extension data", () => {
  const settings = extendedSettings();
  const changed = changeShortcutOverride(settings, "createFolder", "mod+alt+f");
  assert.deepEqual(changed.futureSetting, settings.futureSetting);
  assert.deepEqual(changed.shortcutOverrides, {
    createNote: "mod+alt+n",
    createFolder: "mod+alt+f",
    futureAction: "mod+shift+u",
    futureShape: { enabled: true },
  });
});

test("override reset removes only the selected action", () => {
  const settings = extendedSettings();
  const reset = resetShortcutOverride(settings, "createNote");
  assert.deepEqual(reset.shortcutOverrides, {
    futureAction: "mod+shift+u",
    futureShape: { enabled: true },
  });
  assert.deepEqual(reset.futureSetting, settings.futureSetting);
  assert.equal(resetShortcutOverride(reset, "createNote"), reset);
});

test("reset-all removes every listed override but keeps extension data", () => {
  const settings = {
    ...extendedSettings(),
    shortcutOverrides: {
      createNote: "mod+alt+n",
      createFolder: "mod+alt+f",
      futureAction: "mod+shift+u",
      futureShape: { enabled: true },
    },
  };
  const reset = resetShortcutOverrides(settings, ["createNote", "createFolder"]);
  assert.deepEqual(reset.shortcutOverrides, {
    futureAction: "mod+shift+u",
    futureShape: { enabled: true },
  });
  assert.deepEqual(reset.futureSetting, settings.futureSetting);
});

test("reset-all without matching overrides returns the same document", () => {
  const settings = extendedSettings();
  assert.equal(resetShortcutOverrides(settings, ["createFolder"]), settings);
  assert.equal(
    resetShortcutOverrides(DEFAULT_WORKSPACE_SETTINGS, ["createNote"]),
    DEFAULT_WORKSPACE_SETTINGS,
  );
});

test("links open in the system browser unless the setting is explicitly on", () => {
  assert.equal(opensLinksInApp(DEFAULT_WORKSPACE_SETTINGS), false);
  assert.equal(opensLinksInApp({ ...DEFAULT_WORKSPACE_SETTINGS, openLinksInApp: true }), true);
  assert.equal(opensLinksInApp({ ...DEFAULT_WORKSPACE_SETTINGS, openLinksInApp: "yes" }), false);
  assert.equal(
    opensLinksInApp({ ...DEFAULT_WORKSPACE_SETTINGS, openLinksInApp: undefined }),
    false,
  );
});

test("defaults count as unchanged and each differing preference is counted once", () => {
  const defaults = projectSettings(DEFAULT_WORKSPACE_SETTINGS);
  assert.equal(changedPreferenceCount(defaults), 0);
  assert.equal(settingDiffersFromDefault(defaults, "compactSidebar"), false);
  const changed = projectSettings({
    ...DEFAULT_WORKSPACE_SETTINGS,
    compactSidebar: true,
    theme: "mocha",
  });
  assert.equal(settingDiffersFromDefault(changed, "compactSidebar"), true);
  assert.equal(settingDiffersFromDefault(changed, "theme"), true);
  assert.equal(settingDiffersFromDefault(changed, "showToasts"), false);
  assert.equal(changedPreferenceCount(changed), 2);
});
