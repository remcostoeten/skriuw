import assert from "node:assert/strict";
import { test } from "vitest";
import { matchesShortcut, parseShortcut } from "@remcostoeten/use-shortcut/parser";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import {
  effectiveShortcutKeys,
  isDefaultBinding,
  isKeySequence,
  normalizeRegistryCombo,
  sameCombo,
  sameShortcutOverrides,
  scopeSeparatedConflicts,
  selectShortcutOverrides,
  sequenceHandlerOptions,
  shortcutBindsOnPlatform,
  shortcutExcept,
  shortcutGuarded,
  shortcutGuards,
  shortcutMatchesPhysicalKey,
  shortcutOverridesFromSettings,
} from "@/commands/bindings";
import { findShortcutConflict, findShortcutShares } from "@/commands/shortcut-analysis";
import { SHORTCUT_DEFINITIONS, TAB_INDEX_ACTION_IDS } from "@/commands/definitions";
import type { ShortcutGuard } from "@/commands/definitions";
import { RAIL_ITEMS } from "@/commands/rail-items";
import { activeShortcutScopes } from "@/commands/shortcut-scopes";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import type { RendererState } from "@skriuw/renderer-core/store/types";

const APP_ROUTES: readonly AppRoute[] = ["notes", "trash", "tags", "people", "history", "journal"];

const platformModifier = parseShortcut("mod+k").modifiers.meta ? "meta" : "ctrl";
const otherModifier = platformModifier === "meta" ? "ctrl" : "meta";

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

test("sameCombo ignores case, spacing, and modifier order", () => {
  assert.equal(sameCombo("Shift + MOD + K", "mod+shift+k"), true);
  assert.equal(sameCombo("K", "k"), true);
  assert.equal(sameCombo("mod+k", "mod+j"), false);
  assert.equal(sameCombo("mod+k", "mod+shift+k"), false);
});

test("sameCombo resolves mod to the platform modifier like the runtime matcher", () => {
  assert.equal(sameCombo("mod+k", `${platformModifier}+k`), true);
  assert.equal(sameCombo("mod+k", `${otherModifier}+k`), false);
});

test("overrides from settings keep known actions and drop junk", () => {
  const overrides = shortcutOverridesFromSettings(
    settingsWith({ createNote: "mod+alt+n", unknownAction: "mod+x", createFolder: 3 }),
  );
  assert.deepEqual(overrides, { createNote: "mod+alt+n" });
  assert.deepEqual(shortcutOverridesFromSettings(settingsWith(null)), {});
});

test("overrides from the same settings object are one shared reference", () => {
  const settings = settingsWith({ createNote: "mod+alt+n" });
  assert.equal(shortcutOverridesFromSettings(settings), shortcutOverridesFromSettings(settings));
});

test("overrides from new settings with the same content are equal but their own object", () => {
  const first = shortcutOverridesFromSettings(settingsWith({ createNote: "mod+alt+n" }));
  const second = shortcutOverridesFromSettings(settingsWith({ createNote: "mod+alt+n" }));
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
});

test("the overrides selector reads the store settings", () => {
  const state: Pick<RendererState, "settings"> = {
    settings: settingsWith({ createNote: "mod+alt+n" }),
  };
  assert.equal(selectShortcutOverrides(state).createNote, "mod+alt+n");
  assert.equal(selectShortcutOverrides(state), selectShortcutOverrides(state));
});

test("sameShortcutOverrides compares overrides by entry", () => {
  const overrides = { createNote: "mod+alt+n" };
  assert.equal(sameShortcutOverrides(overrides, { createNote: "mod+alt+n" }), true);
  assert.equal(sameShortcutOverrides(overrides, { createNote: "mod+shift+n" }), false);
  assert.equal(
    sameShortcutOverrides(overrides, { createNote: "mod+alt+n", createFolder: "mod+alt+f" }),
    false,
  );
});

test("effective keys prefer the override and fall back to the definition", () => {
  const createNote = SHORTCUT_DEFINITIONS.find((definition) => definition.id === "createNote");
  assert.ok(createNote);
  assert.equal(effectiveShortcutKeys(createNote, { createNote: "mod+alt+n" }), "mod+alt+n");
  assert.equal(effectiveShortcutKeys(createNote, {}), "mod+n");
});

test("conflicts are detected against effective bindings, not just defaults", () => {
  assert.equal(findShortcutConflict({}, "createNote", "mod+shift+n")?.actionId, "createFolder");
  assert.equal(findShortcutConflict({}, "createNote", "MOD + Shift + N")?.actionId, "createFolder");
  assert.equal(
    findShortcutConflict({}, "createNote", `${platformModifier}+shift+n`)?.actionId,
    "createFolder",
  );
  assert.equal(
    findShortcutConflict({}, "createNote", "mod+alt+n")?.actionId,
    "createNoteFromTemplate",
  );
  assert.equal(findShortcutConflict({}, "createNote", "mod+alt+u"), null);
  assert.equal(
    findShortcutConflict({ createFolder: "mod+alt+f" }, "createNote", "mod+shift+n"),
    null,
  );
  assert.equal(
    findShortcutConflict({ createFolder: "mod+alt+f" }, "createNote", "mod+alt+f")?.actionId,
    "createFolder",
  );
});

test("a drawing key layers over a window binding instead of conflicting with it", () => {
  assert.equal(findShortcutConflict({}, "collapseAllFolders", "e"), null);
  assert.deepEqual(
    findShortcutShares({}, "collapseAllFolders", "e").map((share) => [
      share.actionId,
      share.overlap,
    ]),
    [["drawEraser", "layered"]],
  );
  assert.equal(findShortcutConflict({}, "drawEraser", "mod+p"), null);
  assert.equal(findShortcutConflict({}, "drawEraser", "p")?.actionId, "drawPen");
  assert.equal(findShortcutConflict({}, "collapseAllFolders", "mod+p")?.actionId, "togglePinNote");
});

test("keys on screens that are never open together can share a combo", () => {
  const journalKey = SHORTCUT_DEFINITIONS.find((entry) => entry.scopes === "journal");
  const mediaKey = SHORTCUT_DEFINITIONS.find((entry) => entry.scopes === "media");
  assert.ok(journalKey);
  assert.ok(mediaKey);
  const mediaCombo = effectiveShortcutKeys(mediaKey, {});
  assert.equal(findShortcutConflict({}, journalKey.id, mediaCombo), null);
  assert.equal(
    findShortcutShares({}, journalKey.id, mediaCombo).find(
      (share) => share.actionId === mediaKey.id,
    )?.overlap,
    "separate",
  );
});

test("default binding detection treats an equal override as default", () => {
  const createNote = SHORTCUT_DEFINITIONS.find((definition) => definition.id === "createNote");
  assert.ok(createNote);
  assert.equal(isDefaultBinding(createNote, {}), true);
  assert.equal(isDefaultBinding(createNote, { createNote: "MOD+N" }), true);
  assert.equal(isDefaultBinding(createNote, { createNote: `${platformModifier}+n` }), true);
  assert.equal(isDefaultBinding(createNote, { createNote: "mod+alt+n" }), false);
});

test("guards default to blocking typing unless the definition opts out", () => {
  const findInNote = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "findInNote");
  const searchMatchCase = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "searchMatchCase");
  assert.ok(findInNote);
  assert.ok(searchMatchCase);
  assert.deepEqual(shortcutGuards(findInNote, true), []);
  assert.deepEqual(shortcutGuards(findInNote, false), ["typing"]);
  assert.equal(shortcutExcept(findInNote, true), undefined);
  assert.equal(typeof shortcutExcept(findInNote, false), "function");
});

test("rename current note defers to text fields, the sidebar tree, and modals", () => {
  const renameCurrentNote = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "renameCurrentNote");
  assert.ok(renameCurrentNote);
  assert.equal(effectiveShortcutKeys(renameCurrentNote, {}), "f2");
  assert.deepEqual(shortcutGuards(renameCurrentNote, true), ["textField", "sidebarTree", "modal"]);
  assert.equal(findShortcutConflict({}, "renameCurrentNote", "f2"), null);
});

test("guard predicates read the event target's field, tree, and modal context", () => {
  const guards = ["textField", "sidebarTree"] as const;
  const editorTarget = { tagName: "DIV", isContentEditable: true, closest: () => null };
  const inputTarget = { tagName: "INPUT", closest: () => null };
  const treeRow = { tagName: "BUTTON", closest: (selector: string) => ({ selector }) };

  assert.equal(shortcutGuarded(guards, { target: editorTarget }), false);
  assert.equal(shortcutGuarded(guards, { target: inputTarget }), true);
  assert.equal(shortcutGuarded(guards, { target: treeRow }), true);
  assert.equal(shortcutGuarded(guards, { target: null }), false);
  assert.equal(shortcutGuarded(["typing"], { target: editorTarget }), true);
});

test("a plain F2 keypress matches the rename binding", () => {
  const parsed = parseShortcut("f2");
  const pressed = {
    key: "F2",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  } as KeyboardEvent;
  assert.equal(matchesShortcut(pressed, parsed), true);
  assert.equal(matchesShortcut({ ...pressed, shiftKey: true } as KeyboardEvent, parsed), false);
});

test("trash current note binds both delete keys and stays silent while typing", () => {
  const trashCurrentNote = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "trashCurrentNote");
  assert.ok(trashCurrentNote);
  assert.equal(effectiveShortcutKeys(trashCurrentNote, {}), "mod+backspace");
  assert.equal(trashCurrentNote.secondaryKeys, "mod+delete");
  assert.equal(trashCurrentNote.worksWhileTyping, undefined);
  assert.equal(trashCurrentNote.secondaryWorksWhileTyping, undefined);
  assert.deepEqual(shortcutGuards(trashCurrentNote, false), ["typing", "sidebarTree", "modal"]);
  assert.equal(findShortcutConflict({}, "trashCurrentNote", "mod+backspace"), null);
  assert.ok((trashCurrentNote.description ?? "").includes("deletes a word"));
});

test("mod+backspace and mod+delete both match the trash binding", () => {
  const base = { key: "Backspace", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  function withMod(key: string) {
    return { ...base, key, [modifier]: true } as unknown as KeyboardEvent;
  }
  assert.equal(matchesShortcut(withMod("Backspace"), parseShortcut("mod+backspace")), true);
  assert.equal(matchesShortcut(withMod("Delete"), parseShortcut("mod+delete")), true);
  assert.equal(
    matchesShortcut(base as unknown as KeyboardEvent, parseShortcut("mod+backspace")),
    false,
  );
});

test("duplicate current note fires from the editor and from the sidebar tree", () => {
  const duplicateCurrentNote = SHORTCUT_DEFINITIONS.find(
    (entry) => entry.id === "duplicateCurrentNote",
  );
  assert.ok(duplicateCurrentNote);
  assert.equal(effectiveShortcutKeys(duplicateCurrentNote, {}), "mod+shift+d");
  assert.deepEqual(shortcutGuards(duplicateCurrentNote, true), ["textField", "modal"]);
  assert.equal(findShortcutConflict({}, "duplicateCurrentNote", "mod+shift+d"), null);

  const guards = shortcutGuards(duplicateCurrentNote, true);
  const treeRow = { tagName: "BUTTON", closest: (selector: string) => ({ selector }) };
  const editorTarget = { tagName: "DIV", isContentEditable: true, closest: () => null };
  const renameInput = { tagName: "INPUT", closest: () => null };
  assert.equal(shortcutGuarded(guards, { target: treeRow }), false);
  assert.equal(shortcutGuarded(guards, { target: editorTarget }), false);
  assert.equal(shortcutGuarded(guards, { target: renameInput }), true);
});

test("mod+shift+d matches the duplicate binding and plain d does not", () => {
  const parsed = parseShortcut("mod+shift+d");
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = { key: "d", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  const pressed = { ...base, shiftKey: true, [modifier]: true } as unknown as KeyboardEvent;
  assert.equal(matchesShortcut(pressed, parsed), true);
  assert.equal(matchesShortcut(base as unknown as KeyboardEvent, parsed), false);
  assert.equal(
    matchesShortcut({ ...base, [modifier]: true } as unknown as KeyboardEvent, parsed),
    false,
  );
});

test("document edge jumps are editor-bound, rebindable, and conflict-free", () => {
  for (const [id, keys] of [
    ["goToDocumentStart", "ctrl+arrowup"],
    ["goToDocumentEnd", "ctrl+arrowdown"],
  ] as const) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition);
    assert.equal(effectiveShortcutKeys(definition, {}), keys);
    assert.equal(definition.boundInEditor, true);
    assert.deepEqual(shortcutGuards(definition, true), []);
    assert.equal(findShortcutConflict({}, id, keys), null);
    assert.ok((definition.description ?? "").includes("VS Code"));
  }
});

test("the ctrl+arrow document edge defaults stay off macOS but a rebind binds everywhere", () => {
  const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "goToDocumentStart");
  assert.ok(definition);
  assert.equal(shortcutBindsOnPlatform(definition, {}, "linux"), true);
  assert.equal(shortcutBindsOnPlatform(definition, {}, "windows"), true);
  assert.equal(shortcutBindsOnPlatform(definition, {}, "mac"), false);
  assert.equal(
    shortcutBindsOnPlatform(definition, { goToDocumentStart: "mod+alt+arrowup" }, "mac"),
    true,
  );
});

test("a binding without a platform list registers on every platform", () => {
  const createNote = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "createNote");
  assert.ok(createNote);
  for (const platform of ["mac", "windows", "linux"] as const) {
    assert.equal(shortcutBindsOnPlatform(createNote, {}, platform), true);
  }
});

test("ctrl+arrowup and ctrl+arrowdown match only with ctrl held", () => {
  const base = { key: "ArrowUp", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  function pressed(key: string) {
    return { ...base, key, ctrlKey: true } as unknown as KeyboardEvent;
  }
  assert.equal(matchesShortcut(pressed("ArrowUp"), parseShortcut("ctrl+arrowup")), true);
  assert.equal(matchesShortcut(pressed("ArrowDown"), parseShortcut("ctrl+arrowdown")), true);
  assert.equal(
    matchesShortcut(base as unknown as KeyboardEvent, parseShortcut("ctrl+arrowup")),
    false,
  );
  assert.equal(
    matchesShortcut(
      { ...base, ctrlKey: true, altKey: true } as unknown as KeyboardEvent,
      parseShortcut("ctrl+arrowup"),
    ),
    false,
  );
});

test("find and replace shares the find scope and adds a macOS-safe alternate", () => {
  const findAndReplace = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "findAndReplaceInNote");
  const findInNote = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "findInNote");
  assert.ok(findAndReplace);
  assert.ok(findInNote);
  assert.equal(effectiveShortcutKeys(findAndReplace, {}), "mod+h");
  assert.equal(findAndReplace.secondaryKeys, "mod+alt+f");
  assert.equal(findAndReplace.secondaryWorksWhileTyping, true);
  assert.equal(findAndReplace.scopes, findInNote.scopes);
  assert.deepEqual(shortcutGuards(findAndReplace, true), []);
  assert.equal(findShortcutConflict({}, "findAndReplaceInNote", "mod+h"), null);
  assert.equal(findShortcutConflict({}, "findAndReplaceInNote", "mod+f")?.actionId, "findInNote");
});

test("mod+h matches find and replace while a plain h keeps typing", () => {
  const parsed = parseShortcut("mod+h");
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = { key: "h", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut({ ...base, [modifier]: true } as unknown as KeyboardEvent, parsed),
    true,
  );
  assert.equal(matchesShortcut(base as unknown as KeyboardEvent, parsed), false);
  assert.equal(
    matchesShortcut(
      { ...base, key: "f", [modifier]: true, altKey: true } as unknown as KeyboardEvent,
      parseShortcut("mod+alt+f"),
    ),
    true,
  );
});

test("jump to line is unscoped so both editor modes can bind it", () => {
  const jumpToLine = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "jumpToLine");
  assert.ok(jumpToLine);
  assert.equal(effectiveShortcutKeys(jumpToLine, {}), "mod+g");
  assert.equal(jumpToLine.scopes, undefined);
  assert.equal(jumpToLine.boundInEditor, true);
  assert.deepEqual(shortcutGuards(jumpToLine, true), []);
  assert.equal(findShortcutConflict({}, "jumpToLine", "mod+g"), null);
});

test("mod+g matches jump to line and a plain g keeps typing", () => {
  const parsed = parseShortcut("mod+g");
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = { key: "g", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut({ ...base, [modifier]: true } as unknown as KeyboardEvent, parsed),
    true,
  );
  assert.equal(matchesShortcut(base as unknown as KeyboardEvent, parsed), false);
  assert.equal(
    matchesShortcut(
      { ...base, [modifier]: true, shiftKey: true } as unknown as KeyboardEvent,
      parsed,
    ),
    false,
  );
});

/**
 * Whether two actions declare their shared combo, which only an editor-bound
 * binding that arbitrates the keypress at runtime is allowed to do.
 */
function sharesComboByDesign(left: string, right: string): boolean {
  return SHORTCUT_DEFINITIONS.some(
    (definition) =>
      (definition.id === left && definition.sharesComboWith === right) ||
      (definition.id === right && definition.sharesComboWith === left),
  );
}

/**
 * No two primaries share a combo, regardless of scope. Alternates are allowed
 * to overlap a scope-separated primary, so the cross-slot case belongs to the
 * scope-aware test below rather than here.
 */
test("every default binding is free of overlaps", () => {
  for (const definition of SHORTCUT_DEFINITIONS) {
    const keys = effectiveShortcutKeys(definition, {});
    for (const other of SHORTCUT_DEFINITIONS) {
      if (other.id === definition.id || sharesComboByDesign(definition.id, other.id)) {
        continue;
      }
      assert.equal(
        sameCombo(effectiveShortcutKeys(other, {}), keys),
        false,
        `${definition.id} overlaps ${other.id} on "${keys}"`,
      );
    }
  }
});

/**
 * A declared overlap is only safe because the editor-bound holder decides per
 * keypress whether to claim the event, so the declaration is meaningless on a
 * window binding.
 */
test("a deliberately shared combo is claimed by an editor-bound binding", () => {
  for (const definition of SHORTCUT_DEFINITIONS) {
    if (definition.sharesComboWith === undefined) {
      continue;
    }
    assert.equal(
      definition.boundInEditor,
      true,
      `${definition.id} shares a combo without an editor surface to arbitrate it`,
    );
    assert.ok(
      SHORTCUT_DEFINITIONS.some((other) => other.id === definition.sharesComboWith),
      `${definition.id} shares a combo with an unknown action`,
    );
  }
});

/**
 * Two bindings may share a combo only when they can never fire on the same
 * keypress. Covers alternates as well as primaries, and pairs them across every
 * scope set the workspace can actually be in, so a shared plain key is only
 * legal when a scope or a guard keeps the two apart.
 */
test("no two bindings that can be active together share a combo", () => {
  type Slot = {
    id: string;
    slot: string;
    keys: string;
    scopes: readonly string[];
    guards: readonly ShortcutGuard[];
  };

  const slots: Slot[] = [];
  for (const definition of SHORTCUT_DEFINITIONS) {
    const scopes =
      definition.scopes === undefined
        ? []
        : Array.isArray(definition.scopes)
          ? definition.scopes
          : [definition.scopes];
    slots.push({
      id: definition.id,
      slot: "primary",
      keys: effectiveShortcutKeys(definition, {}),
      scopes,
      guards: shortcutGuards(definition, definition.worksWhileTyping === true),
    });
    if (definition.secondaryKeys) {
      slots.push({
        id: definition.id,
        slot: "alternate",
        keys: definition.secondaryKeys,
        scopes,
        guards: shortcutGuards(definition, definition.secondaryWorksWhileTyping === true),
      });
    }
  }

  const targets = {
    "a plain element": { tagName: "DIV", isContentEditable: false, closest: () => null },
    "a text field": { tagName: "INPUT", isContentEditable: false, closest: () => null },
    "the note body": { tagName: "DIV", isContentEditable: true, closest: () => null },
    "the sidebar tree": {
      tagName: "DIV",
      isContentEditable: false,
      closest: (selector: string) => (selector.includes("tree") ? {} : null),
    },
  };

  const scopeSets: string[][] = [];
  for (const route of APP_ROUTES) {
    for (const noteFocused of [false, true]) {
      for (const tabsEnabled of [false, true]) {
        for (const splitActive of [false, true]) {
          scopeSets.push(activeShortcutScopes(route, noteFocused, tabsEnabled, splitActive));
        }
      }
    }
  }

  for (const scopeSet of scopeSets) {
    const live = slots.filter(
      (slot) => slot.scopes.length === 0 || slot.scopes.some((s) => scopeSet.includes(s)),
    );
    for (let i = 0; i < live.length; i += 1) {
      for (let j = i + 1; j < live.length; j += 1) {
        const a = live[i]!;
        const b = live[j]!;
        if (a.id === b.id || !sameCombo(a.keys, b.keys) || sharesComboByDesign(a.id, b.id)) {
          continue;
        }
        for (const [where, target] of Object.entries(targets)) {
          const bothFire =
            !shortcutGuarded(a.guards, { target }) && !shortcutGuarded(b.guards, { target });
          assert.equal(
            bothFire,
            false,
            `${a.id} (${a.slot}) and ${b.id} (${b.slot}) both fire on "${a.keys}" in ${where} with scopes [${scopeSet.join(", ")}]`,
          );
        }
      }
    }
  }
});

test("tab access is generated for every digit and scoped to the tabbed workspace", () => {
  const ids = [...TAB_INDEX_ACTION_IDS, "openLastTab"] as const;
  assert.equal(TAB_INDEX_ACTION_IDS.length, 9);
  for (const [index, id] of ids.entries()) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition, `${id} has no definition`);
    assert.equal(
      effectiveShortcutKeys(definition, {}),
      id === "openLastTab" ? "alt+0" : `alt+${index + 1}`,
    );
    assert.equal(definition.group, "Tabs");
    assert.equal(definition.scopes, "tabs");
    assert.deepEqual(shortcutGuards(definition, true), ["modal"]);
    assert.equal(findShortcutConflict({}, id, effectiveShortcutKeys(definition, {})), null);
  }
});

test("tab access uses alt digits so it never collides with the mod digit bindings", () => {
  for (const [id, keys] of [
    ["focusEditor", "mod+2"],
    ["focusMetadata", "mod+3"],
    ["zoomReset", "mod+0"],
  ] as const) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition);
    assert.equal(effectiveShortcutKeys(definition, {}), keys);
    assert.equal(findShortcutConflict({}, id, keys), null);
  }
  assert.equal(sameCombo("alt+2", "mod+2"), false);
  assert.equal(sameCombo("alt+0", "mod+0"), false);
});

test("alt+4 matches the fourth tab binding and a bare 4 keeps typing", () => {
  const parsed = parseShortcut("alt+4");
  const base = { key: "4", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut({ ...base, altKey: true } as unknown as KeyboardEvent, parsed),
    true,
  );
  assert.equal(matchesShortcut(base as unknown as KeyboardEvent, parsed), false);
  assert.equal(
    matchesShortcut({ ...base, altKey: true, shiftKey: true } as unknown as KeyboardEvent, parsed),
    false,
  );
});

test("tab management binds reopen and the two move keys, scoped to the tabbed workspace", () => {
  for (const [id, keys] of [
    ["reopenClosedTab", "mod+shift+w"],
    ["moveTabLeft", "ctrl+shift+pageup"],
    ["moveTabRight", "ctrl+shift+pagedown"],
  ] as const) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition, `${id} has no definition`);
    assert.equal(effectiveShortcutKeys(definition, {}), keys);
    assert.equal(definition.group, "Tabs");
    assert.equal(definition.scopes, "tabs");
    assert.deepEqual(shortcutGuards(definition, true), ["modal"]);
    assert.equal(findShortcutConflict({}, id, keys), null);
  }
});

test("reopen closed tab may share ctrl+shift+t with New tag, which only fires in tags", () => {
  const createTag = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "createTag");
  assert.ok(createTag);
  assert.equal(effectiveShortcutKeys(createTag, {}), "mod+shift+t");
  assert.equal(findShortcutConflict({}, "reopenClosedTab", "mod+shift+t"), null);
  assert.deepEqual(
    findShortcutShares({}, "reopenClosedTab", "mod+shift+t").map((share) => [
      share.actionId,
      share.overlap,
    ]),
    [["createTag", "separate"]],
  );
  const closeTab = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "closeTab");
  assert.ok(closeTab);
  assert.equal(sameCombo(effectiveShortcutKeys(closeTab, {}), "mod+shift+w"), false);
});

test("mod+shift+w and ctrl+shift+pageup match their tab management bindings", () => {
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = { key: "w", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut(
      { ...base, shiftKey: true, [modifier]: true } as unknown as KeyboardEvent,
      parseShortcut("mod+shift+w"),
    ),
    true,
  );
  assert.equal(
    matchesShortcut(
      { ...base, [modifier]: true } as unknown as KeyboardEvent,
      parseShortcut("mod+shift+w"),
    ),
    false,
  );
  assert.equal(
    matchesShortcut(
      { ...base, key: "PageUp", ctrlKey: true, shiftKey: true } as unknown as KeyboardEvent,
      parseShortcut("ctrl+shift+pageup"),
    ),
    true,
  );
  assert.equal(
    matchesShortcut(
      { ...base, key: "PageDown", ctrlKey: true, shiftKey: true } as unknown as KeyboardEvent,
      parseShortcut("ctrl+shift+pagedown"),
    ),
    true,
  );
});

test("isKeySequence and sequenceHandlerOptions only flag multi-step combos", () => {
  assert.equal(isKeySequence("mod+shift+1"), false);
  assert.equal(isKeySequence("g then t then 1"), true);
  assert.deepEqual(sequenceHandlerOptions("mod+shift+1"), {});
  assert.deepEqual(sequenceHandlerOptions("g then t then 1"), { sequenceTimeout: 1000 });
});

test("physical digit and punctuation codes recover layout-shifted shortcuts", () => {
  const modifiers = parseShortcut("mod+shift+1").modifiers;
  const event = {
    altKey: modifiers.alt,
    code: "Digit1",
    ctrlKey: modifiers.ctrl,
    key: "!",
    metaKey: modifiers.meta,
    shiftKey: modifiers.shift,
  };
  assert.equal(shortcutMatchesPhysicalKey(event, "mod+shift+1"), true);
  const modDigit = parseShortcut("mod+2").modifiers;
  assert.equal(
    shortcutMatchesPhysicalKey(
      {
        ...event,
        code: "Digit2",
        ctrlKey: modDigit.ctrl,
        key: "é",
        metaKey: modDigit.meta,
        shiftKey: false,
      },
      "mod+2",
    ),
    true,
  );
  assert.equal(
    shortcutMatchesPhysicalKey(
      {
        ...event,
        altKey: true,
        code: "Digit4",
        ctrlKey: false,
        key: "ç",
        metaKey: false,
        shiftKey: false,
      },
      "alt+4",
    ),
    true,
  );
  assert.equal(
    shortcutMatchesPhysicalKey({ ...event, code: "Backslash", key: "|" }, "mod+shift+backslash"),
    true,
  );
  assert.equal(
    shortcutMatchesPhysicalKey(
      { ...event, code: "BracketLeft", ctrlKey: true, key: "{" },
      "ctrl+shift+bracketleft",
    ),
    true,
  );
  assert.equal(
    shortcutMatchesPhysicalKey(
      { ...event, code: "BracketRight", ctrlKey: true, key: "}" },
      "ctrl+shift+bracketright",
    ),
    true,
  );
  assert.equal(shortcutMatchesPhysicalKey({ ...event, key: "1" }, "mod+shift+1"), false);
  assert.equal(shortcutMatchesPhysicalKey({ ...event, code: "Numpad1" }, "mod+shift+1"), false);
  assert.equal(shortcutMatchesPhysicalKey({ ...event, shiftKey: false }, "mod+shift+1"), false);
  assert.equal(shortcutMatchesPhysicalKey(event, "g then t then 1"), false);
});

test("rail navigation binds mod+shift+<n>, with a sequence only for trash", () => {
  for (const [index, item] of RAIL_ITEMS.entries()) {
    const position = index + 1;
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === item.actionId);
    assert.ok(definition, `${item.actionId} has no definition`);
    assert.equal(effectiveShortcutKeys(definition, {}), `mod+shift+${position}`);
    assert.equal(
      definition.secondaryKeys,
      item.section === "utility" ? `g then t then ${position}` : undefined,
    );
    assert.equal(definition.group, "Navigation");
    assert.deepEqual(shortcutGuards(definition, true), ["modal"]);
    assert.deepEqual(shortcutGuards(definition, false), ["typing", "modal"]);
    assert.equal(
      findShortcutConflict({}, item.actionId, effectiveShortcutKeys(definition, {})),
      null,
    );
  }
});

test("the trash g-t-5 sequence is guarded off typing but not off the sidebar tree", () => {
  const goToTrash = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "goToTrash");
  assert.ok(goToTrash);
  const guards = shortcutGuards(goToTrash, false);
  const editorTarget = { tagName: "DIV", isContentEditable: true, closest: () => null };
  const renameInput = { tagName: "INPUT", closest: () => null };
  const treeRow = { tagName: "BUTTON", closest: (selector: string) => ({ selector }) };
  assert.equal(shortcutGuarded(guards, { target: editorTarget }), true);
  assert.equal(shortcutGuarded(guards, { target: renameInput }), true);
  assert.equal(shortcutGuarded(guards, { target: treeRow }), false);
});

test("import markdown file is a literal ctrl+shift+o that fires while typing and behind no modal", () => {
  const importMarkdownFile = SHORTCUT_DEFINITIONS.find(
    (entry) => entry.id === "importMarkdownFile",
  );
  assert.ok(importMarkdownFile);
  assert.equal(effectiveShortcutKeys(importMarkdownFile, {}), "ctrl+shift+o");
  assert.deepEqual(shortcutGuards(importMarkdownFile, true), ["modal"]);
  assert.equal(findShortcutConflict({}, "importMarkdownFile", "ctrl+shift+o"), null);
});

test("ctrl+shift+o matches the import binding regardless of the platform mod key", () => {
  const parsed = parseShortcut("ctrl+shift+o");
  const base = { key: "o", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut({ ...base, ctrlKey: true, shiftKey: true } as unknown as KeyboardEvent, parsed),
    true,
  );
  assert.equal(
    matchesShortcut({ ...base, ctrlKey: true } as unknown as KeyboardEvent, parsed),
    false,
  );
});

test("the previous/next note keys fire mid-edit but stay silent behind a modal", () => {
  for (const [id, keys] of [
    ["previousNote", "ctrl+shift+bracketleft"],
    ["nextNote", "ctrl+shift+bracketright"],
  ] as const) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition, `${id} has no definition`);
    assert.equal(effectiveShortcutKeys(definition, {}), keys);
    assert.equal(definition.worksWhileTyping, true);
    assert.equal(definition.scopes, "notes-route");
    assert.deepEqual(shortcutGuards(definition, true), ["modal"]);
    assert.equal(findShortcutConflict({}, id, keys), null);
  }
});

test("previous/next note survive editor focus but defer to an open command palette", () => {
  const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "nextNote");
  assert.ok(definition);
  const guards = shortcutGuards(definition, true);
  const editorTarget = { tagName: "DIV", isContentEditable: true, closest: () => null };
  const sidebarRow = { tagName: "BUTTON", closest: () => ({}) };

  assert.equal(shortcutGuarded(guards, { target: editorTarget }), false);
  assert.equal(shortcutGuarded(guards, { target: sidebarRow }), false);

  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    value: { querySelector: () => ({}) },
    configurable: true,
  });
  try {
    assert.equal(shortcutGuarded(guards, { target: editorTarget }), true);
  } finally {
    if (original) {
      Object.defineProperty(globalThis, "document", original);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
  }
});

test("the directional pane keys are three-modifier chords scoped to an open split", () => {
  for (const [id, keys] of [
    ["focusPaneLeft", "mod+alt+arrowleft"],
    ["focusPaneRight", "mod+alt+arrowright"],
  ] as const) {
    const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
    assert.ok(definition, `${id} has no definition`);
    assert.equal(effectiveShortcutKeys(definition, {}), keys);
    assert.equal(definition.scopes, "split");
    assert.deepEqual(shortcutGuards(definition, true), ["modal"]);
    assert.equal(findShortcutConflict({}, id, keys), null);
    const parsed = parseShortcut(keys);
    assert.equal(parsed.modifiers.alt, true);
    assert.equal(parsed.modifiers.meta || parsed.modifiers.ctrl, true);
  }
});

test("focusEditor documents that it returns to the last-focused split pane", () => {
  const focusEditor = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "focusEditor");
  assert.ok(focusEditor);
  assert.equal(effectiveShortcutKeys(focusEditor, {}), "mod+2");
  assert.match(focusEditor.description ?? "", /split/);
});

test("mod+alt+arrowright matches only with all three modifier states right", () => {
  const parsed = parseShortcut("mod+alt+arrowright");
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = {
    key: "ArrowRight",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };
  assert.equal(
    matchesShortcut(
      { ...base, altKey: true, [modifier]: true } as unknown as KeyboardEvent,
      parsed,
    ),
    true,
  );
  assert.equal(
    matchesShortcut({ ...base, altKey: true } as unknown as KeyboardEvent, parsed),
    false,
  );
  assert.equal(
    matchesShortcut({ ...base, [modifier]: true } as unknown as KeyboardEvent, parsed),
    false,
  );
});

test("the shortcut cheat sheet binds mod+/ app-wide and stays silent behind a modal", () => {
  const help = SHORTCUT_DEFINITIONS.find((entry) => entry.id === "showShortcutHelp");
  assert.ok(help);
  assert.equal(effectiveShortcutKeys(help, {}), "mod+slash");
  assert.equal(help.group, "General");
  assert.equal(help.scopes, undefined);
  assert.equal(help.worksWhileTyping, true);
  assert.deepEqual(shortcutGuards(help, true), ["modal"]);
  assert.equal(findShortcutConflict({}, "showShortcutHelp", "mod+slash"), null);
  assert.equal(shortcutBindsOnPlatform(help, {}, "mac"), true);
});

test("mod+/ matches the cheat sheet while a bare slash keeps typing", () => {
  const parsed = parseShortcut("mod+slash");
  const modifier = parseShortcut("mod+k").modifiers.meta ? "metaKey" : "ctrlKey";
  const base = { key: "/", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    matchesShortcut({ ...base, [modifier]: true } as unknown as KeyboardEvent, parsed),
    true,
  );
  assert.equal(matchesShortcut(base as unknown as KeyboardEvent, parsed), false);
  assert.equal(sameCombo("mod+slash", "mod+/"), true);
  assert.equal(sameCombo("mod+slash", "slash"), false);
});

test("registry combo normalization matches the shortcut library's own keying", () => {
  assert.equal(normalizeRegistryCombo("slash"), "/");
  assert.equal(normalizeRegistryCombo("ctrl+shift+bracketright"), "ctrl+shift+]");
  assert.equal(normalizeRegistryCombo("g then t then 1"), "g t 1");
  assert.match(normalizeRegistryCombo("mod+2"), /^(cmd|ctrl)\+2$/);
});

test("scope-separated bindings are not reported as conflicts", () => {
  const isScopeSeparated = scopeSeparatedConflicts({});
  const slash = normalizeRegistryCombo("slash");
  assert.equal(isScopeSeparated(slash, slash), true);
});

test("a combo two same-scope actions claim is still reported as a conflict", () => {
  const notesAction = SHORTCUT_DEFINITIONS.find((definition) => definition.id === "focusEditor");
  assert.ok(notesAction);
  const collidingId = SHORTCUT_DEFINITIONS.find(
    (definition) =>
      definition.id !== notesAction.id &&
      !definition.boundInEditor &&
      definition.scopes === notesAction.scopes,
  )?.id;
  assert.ok(collidingId);
  const isScopeSeparated = scopeSeparatedConflicts({ [collidingId]: "slash" });
  const slash = normalizeRegistryCombo("slash");
  assert.equal(isScopeSeparated(slash, slash), false);
});

const JOURNAL_STEP_KEYS = [
  ["journalPreviousDay", "bracketleft"],
  ["journalNextDay", "bracketright"],
  ["journalPreviousWeek", "shift+bracketleft"],
  ["journalNextWeek", "shift+bracketright"],
  ["journalPreviousMonth", "alt+bracketleft"],
  ["journalNextMonth", "alt+bracketright"],
  ["journalPreviousYear", "alt+shift+bracketleft"],
  ["journalNextYear", "alt+shift+bracketright"],
] as const;

function journalDefinition(id: string) {
  const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
  assert.ok(definition, `${id} has no definition`);
  return definition;
}

test("journal steps are bracket chords on the main block, scoped to the journal", () => {
  for (const [id, keys] of [...JOURNAL_STEP_KEYS, ["journalGoToDate", "shift+d"] as const]) {
    const definition = journalDefinition(id);
    assert.equal(effectiveShortcutKeys(definition, {}), keys, id);
    assert.equal(definition.scopes, "journal", id);
    assert.equal(definition.group, "Journal", id);
    assert.deepEqual(shortcutGuards(definition, definition.worksWhileTyping === true), [
      "typing",
      "modal",
    ]);
    assert.doesNotMatch(keys, /home|end|page/, id);
  }
});

test("each bracket keypress fires exactly one journal step, on Linux and macOS layouts", () => {
  const events = [
    {
      expected: "journalPreviousDay",
      key: "[",
      code: "BracketLeft",
      shiftKey: false,
      altKey: false,
    },
    { expected: "journalNextDay", key: "]", code: "BracketRight", shiftKey: false, altKey: false },
    {
      expected: "journalPreviousWeek",
      key: "{",
      code: "BracketLeft",
      shiftKey: true,
      altKey: false,
    },
    { expected: "journalNextWeek", key: "}", code: "BracketRight", shiftKey: true, altKey: false },
    {
      expected: "journalPreviousMonth",
      key: "[",
      code: "BracketLeft",
      shiftKey: false,
      altKey: true,
    },
    {
      expected: "journalPreviousMonth",
      key: "“",
      code: "BracketLeft",
      shiftKey: false,
      altKey: true,
    },
    { expected: "journalNextMonth", key: "‘", code: "BracketRight", shiftKey: false, altKey: true },
    {
      expected: "journalPreviousYear",
      key: "{",
      code: "BracketLeft",
      shiftKey: true,
      altKey: true,
    },
    { expected: "journalNextYear", key: "’", code: "BracketRight", shiftKey: true, altKey: true },
  ];
  for (const { expected, ...modifiers } of events) {
    const event = { ...modifiers, ctrlKey: false, metaKey: false };
    const fired = JOURNAL_STEP_KEYS.filter(
      ([, keys]) =>
        matchesShortcut(event as KeyboardEvent, parseShortcut(keys)) ||
        shortcutMatchesPhysicalKey(event, keys),
    ).map(([id]) => id);
    assert.deepEqual(fired, [expected], JSON.stringify(event));
  }
});

test("rebinding onto a journal key names the journal action that owns it", () => {
  assert.equal(
    findShortcutConflict({}, "journalNextMonth", "bracketright")?.actionId,
    "journalNextDay",
  );
  assert.equal(findShortcutConflict({}, "createNote", "alt+bracketright"), null);
  assert.equal(
    findShortcutConflict({}, "toggleCommandPalette", "alt+bracketright")?.actionId,
    "journalNextMonth",
  );
  assert.equal(findShortcutConflict({}, "journalGoToDate", "t")?.actionId, "journalToday");
  assert.equal(findShortcutConflict({}, "journalGoToDate", "mod+g")?.actionId, "jumpToLine");
  assert.equal(findShortcutConflict({}, "journalGoToDate", "mod+alt+d"), null);
  assert.equal(
    findShortcutConflict({ journalNextWeek: "alt+shift+n" }, "createNote", "shift+bracketright"),
    null,
  );
  assert.equal(
    findShortcutConflict({ journalNextWeek: "alt+shift+n" }, "toggleCommandPalette", "alt+shift+n")
      ?.actionId,
    "journalNextWeek",
  );
});

test("focus mode and typewriter scrolling bind free chords on the main block", () => {
  for (const id of ["toggleFocusMode", "toggleTypewriterScrolling"] as const) {
    const definition = shortcutDefinitionOf(id);
    const keys = effectiveShortcutKeys(definition, {});
    assert.doesNotMatch(keys, /home|end|page|f\d/i, `${id} needs a key a 60% board has`);
    assert.equal(findShortcutConflict({}, id, keys), null, `${id} collides`);
    assert.equal(definition.worksWhileTyping, true, `${id} must work from the editor`);
  }
  assert.equal(effectiveShortcutKeys(shortcutDefinitionOf("toggleFocusMode"), {}), "mod+shift+f");
  assert.equal(
    effectiveShortcutKeys(shortcutDefinitionOf("toggleTypewriterScrolling"), {}),
    "mod+shift+y",
  );
});

test("focus mode is scoped to the notes route while typewriter scrolling works anywhere", () => {
  assert.equal(shortcutDefinitionOf("toggleFocusMode").scopes, "notes-route");
  assert.equal(shortcutDefinitionOf("toggleTypewriterScrolling").scopes, undefined);
});

test("mod+shift+f matches the focus mode binding and a plain shift+f keeps typing", () => {
  const parsed = parseShortcut("mod+shift+f");
  const base = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: true, key: "F" };
  assert.equal(
    matchesShortcut({ ...base, [`${platformModifier}Key`]: true } as KeyboardEvent, parsed),
    true,
  );
  assert.equal(matchesShortcut(base as KeyboardEvent, parsed), false);
});

test("the on-screen keyboard toggle binds a free chord a 60% board has", () => {
  const definition = shortcutDefinitionOf("toggleOnScreenKeyboard");
  const keys = effectiveShortcutKeys(definition, {});
  assert.equal(keys, "mod+alt+k");
  assert.doesNotMatch(keys, /home|end|page|f\d/i);
  assert.equal(findShortcutConflict({}, "toggleOnScreenKeyboard", keys), null);
  assert.equal(definition.worksWhileTyping, true);
});

function shortcutDefinitionOf(id: string) {
  const definition = SHORTCUT_DEFINITIONS.find((entry) => entry.id === id);
  assert.ok(definition, id);
  return definition;
}
