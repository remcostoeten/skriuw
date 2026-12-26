import { t } from "@/shared/i18n/translate";
import {
  QUIT_ACTION_ID,
  normalizeRegistryCombo,
  sameCombo,
  shortcutComboOwners,
  shortcutCombos,
  shortcutDefinition,
} from "./bindings";
import type { ShortcutConflict, ShortcutOverrides } from "./bindings";
import { SHORTCUT_DEFINITIONS } from "./definitions";
import type { ShortcutActionId, ShortcutDefinition } from "./definitions";
import { shortcutRoutes, shortcutTakesPrecedence } from "./shortcut-conditions";
import type { ShortcutConditions } from "./shortcut-conditions";

export type ShortcutOverlap = "conflict" | "layered" | "separate" | "prefix";

export type ShortcutUsage = ShortcutConflict & {
  keys: string;
  overlap: ShortcutOverlap;
};

export type ShortcutShare = ShortcutConflict & {
  overlap: Exclude<ShortcutOverlap, "conflict" | "prefix">;
};

function declaredShare(left: ShortcutDefinition, right: ShortcutDefinition): boolean {
  return left.sharesComboWith === right.id || right.sharesComboWith === left.id;
}

/**
 * @name shortcutOverlap
 * @description Whether two bindings could fire on the same keypress, from the
 * routes each fires on after the user's conditions and whether one sits on a
 * layered surface. Quit always conflicts, because it is destructive.
 *
 * @example
 * const overlap = shortcutOverlap(eraser, collapseAllFolders, conditions);
 */
export function shortcutOverlap(
  left: ShortcutDefinition,
  right: ShortcutDefinition,
  conditions: ShortcutConditions = {},
): Exclude<ShortcutOverlap, "prefix"> {
  if (left.id === QUIT_ACTION_ID || right.id === QUIT_ACTION_ID) {
    return "conflict";
  }
  const rightRoutes = new Set(shortcutRoutes(right, conditions));
  if (!shortcutRoutes(left, conditions).some((route) => rightRoutes.has(route))) {
    return "separate";
  }
  if (declaredShare(left, right)) {
    return "layered";
  }
  return shortcutTakesPrecedence(left) === shortcutTakesPrecedence(right) ? "conflict" : "layered";
}

/**
 * @name findShortcutConflict
 * @description The action whose binding already uses `combo` while it could
 * fire on the same keypress as `actionId`. Null means the combo is free.
 * Alternates count. Bindings kept apart by their screens or by a layered
 * surface do not block each other; `findShortcutShares` lists those.
 *
 * @example
 * const conflict = findShortcutConflict(overrides, "createNote", "mod+p", holdKey, conditions);
 */
export function findShortcutConflict(
  overrides: ShortcutOverrides,
  actionId: ShortcutActionId,
  combo: string,
  holdKey: string | null = null,
  conditions: ShortcutConditions = {},
): ShortcutConflict | null {
  if (holdKey !== null && sameCombo(holdKey, combo)) {
    return { actionId: QUIT_ACTION_ID, label: t("settingsShortcuts.holdToQuit"), slot: "hold" };
  }
  const target = shortcutDefinition(actionId);
  return (
    shortcutComboOwners(overrides, combo, actionId).find(
      (owner) =>
        shortcutOverlap(target, shortcutDefinition(owner.actionId), conditions) === "conflict",
    ) ?? null
  );
}

/**
 * @name findShortcutShares
 * @description The actions that also answer to `combo` but never fire on the
 * same keypress as `actionId`, with how they are kept apart.
 *
 * @example
 * const shares = findShortcutShares(overrides, "collapseAllFolders", "e", conditions);
 */
export function findShortcutShares(
  overrides: ShortcutOverrides,
  actionId: ShortcutActionId,
  combo: string,
  conditions: ShortcutConditions = {},
): ShortcutShare[] {
  const target = shortcutDefinition(actionId);
  return shortcutComboOwners(overrides, combo, actionId).flatMap((owner) => {
    const overlap = shortcutOverlap(target, shortcutDefinition(owner.actionId), conditions);
    return overlap === "conflict" ? [] : [{ ...owner, overlap }];
  });
}

type ComboEntry = {
  definition: ShortcutDefinition;
  slot: "primary" | "secondary";
  keys: string;
  normalized: string;
  firstStep: string;
  sequence: boolean;
};

function comboEntries(overrides: ShortcutOverrides): readonly ComboEntry[] {
  return SHORTCUT_DEFINITIONS.flatMap((definition) =>
    shortcutCombos(definition, overrides).map((combo) => {
      const normalized = normalizeRegistryCombo(combo.keys);
      const steps = normalized.split(" ");
      return {
        definition,
        slot: combo.slot,
        keys: combo.keys,
        normalized,
        firstStep: steps[0] ?? normalized,
        sequence: steps.length > 1,
      };
    }),
  );
}

function pushUsage(
  usages: Map<ShortcutActionId, ShortcutUsage[]>,
  owner: ComboEntry,
  other: ComboEntry,
  overlap: ShortcutOverlap,
): void {
  const list = usages.get(owner.definition.id) ?? [];
  if (list.some((usage) => usage.actionId === other.definition.id)) {
    return;
  }
  list.push({
    actionId: other.definition.id,
    label: other.definition.label,
    slot: other.slot,
    keys: other.keys,
    overlap,
  });
  usages.set(owner.definition.id, list);
}

/**
 * @name analyzeShortcutUsage
 * @description For every action, the other actions that answer to one of its
 * combos or whose sequence starts with one of its chords, each classified by
 * how they overlap. Powers the conflict and shared-key markers in settings.
 *
 * @example
 * const usage = analyzeShortcutUsage(overrides, conditions);
 * const conflicts = usage.get("createNote")?.filter((entry) => entry.overlap === "conflict");
 */
export function analyzeShortcutUsage(
  overrides: ShortcutOverrides,
  conditions: ShortcutConditions,
): ReadonlyMap<ShortcutActionId, readonly ShortcutUsage[]> {
  const entries = comboEntries(overrides);
  const byCombo = new Map<string, ComboEntry[]>();
  const sequencesByFirstStep = new Map<string, ComboEntry[]>();
  for (const entry of entries) {
    byCombo.set(entry.normalized, [...(byCombo.get(entry.normalized) ?? []), entry]);
    if (entry.sequence) {
      sequencesByFirstStep.set(entry.firstStep, [
        ...(sequencesByFirstStep.get(entry.firstStep) ?? []),
        entry,
      ]);
    }
  }
  const usages = new Map<ShortcutActionId, ShortcutUsage[]>();
  for (const group of byCombo.values()) {
    for (const left of group) {
      for (const right of group) {
        if (left.definition.id === right.definition.id) {
          continue;
        }
        pushUsage(
          usages,
          left,
          right,
          shortcutOverlap(left.definition, right.definition, conditions),
        );
      }
    }
  }
  for (const chord of entries) {
    if (chord.sequence) {
      continue;
    }
    for (const sequence of sequencesByFirstStep.get(chord.normalized) ?? []) {
      if (
        sequence.definition.id === chord.definition.id ||
        shortcutOverlap(chord.definition, sequence.definition, conditions) !== "conflict"
      ) {
        continue;
      }
      pushUsage(usages, chord, sequence, "prefix");
      pushUsage(usages, sequence, chord, "prefix");
    }
  }
  return usages;
}

/**
 * @name shortcutsUsingCombo
 * @description The actions with a combo equal to `combo`, or with a sequence
 * that starts with it. Drives searching the settings by pressing keys.
 *
 * @example
 * const ids = shortcutsUsingCombo(overrides, "mod+p");
 */
export function shortcutsUsingCombo(
  overrides: ShortcutOverrides,
  combo: string,
): ReadonlySet<ShortcutActionId> {
  const normalized = normalizeRegistryCombo(combo);
  return new Set(
    comboEntries(overrides)
      .filter((entry) => entry.normalized === normalized || entry.firstStep === normalized)
      .map((entry) => entry.definition.id),
  );
}
