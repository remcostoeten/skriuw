import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShortcutMap } from "@remcostoeten/use-shortcut/react";
import type {
  ShortcutConflict as RegistryShortcutConflict,
  ShortcutMap,
} from "@remcostoeten/use-shortcut/react";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import { activeShortcutScopes } from "./shortcut-scopes";
import { trackSequencePresses } from "./sequence-pending";
import { opensNotesInTabs } from "@skriuw/renderer-core/settings/open-notes-in-tabs";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { armQuitHold, cancelQuitHold } from "./quit-hold";
import {
  QUIT_ACTION_ID,
  effectiveShortcutKeys,
  holdWorksWhileTyping,
  quitHoldKey,
  shortcutDefinition,
  shortcutShadowedByQuit,
  sameShortcutOverrides,
  sequenceHandlerOptions,
  shortcutExcept,
  shortcutMatchesPhysicalKey,
  scopeSeparatedConflicts,
  selectShortcutOverrides,
  shortcutScopesActive,
} from "./bindings";
import { SHORTCUT_DEFINITIONS } from "./definitions";
import type { ShortcutActionId, ShortcutDefinition } from "./definitions";
import {
  sameShortcutConditions,
  selectShortcutConditions,
  shortcutRouteGate,
  shortcutWorksWhileTyping,
} from "./shortcut-conditions";
import type { ShortcutConditions } from "./shortcut-conditions";

type ShortcutActions = Record<ShortcutActionId, () => void>;

type BindingGate = (event: KeyboardEvent) => boolean;

function bindingExcept(
  definition: ShortcutDefinition,
  worksWhileTyping: boolean,
  conditions: ShortcutConditions,
  routeRef: { current: AppRoute },
): BindingGate | undefined {
  const guard = shortcutExcept(definition, worksWhileTyping);
  const silentOn = shortcutRouteGate(definition, conditions);
  if (silentOn === null) {
    return guard;
  }
  return (event) => silentOn(routeRef.current) || (guard?.(event) ?? false);
}

function secondaryWorksWhileTyping(
  definition: ShortcutDefinition,
  conditions: ShortcutConditions,
): boolean {
  return (
    definition.secondaryWorksWhileTyping === true &&
    conditions[definition.id]?.whileTyping !== false
  );
}

function selectTabsEnabled(state: RendererState): boolean {
  return opensNotesInTabs(state.settings);
}

function selectQuitHoldKey(state: RendererState): string | null {
  return quitHoldKey(state.settings);
}

function selectSplitActive(state: RendererState): boolean {
  return state.panes.length > 1;
}

type Props = {
  store: RendererStore;
  actions: ShortcutActions;
  route: AppRoute;
  /**
   * Suspends every workspace shortcut, e.g. while a modal owns the keyboard.
   * Keeps modal-local keys (Escape, recorder capture) from racing global
   * bindings.
   */
  suspended?: boolean;
  activeWhileSuspended?: ShortcutActionId;
};

/**
 * Tracks whether keyboard focus sits inside the editor pane, which holds both
 * the ProseMirror surface and the search widget. Gates the `note-focus` scope
 * so keys like `mod+f` only fire while the user is in the note.
 */
function useNoteFocusScope(): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    function syncFocus() {
      setFocused(
        document.activeElement instanceof HTMLElement &&
          document.activeElement.closest(".editor-pane") !== null,
      );
    }
    syncFocus();
    document.addEventListener("focusin", syncFocus);
    document.addEventListener("focusout", syncFocus);
    return () => {
      document.removeEventListener("focusin", syncFocus);
      document.removeEventListener("focusout", syncFocus);
    };
  }, []);
  return focused;
}

/**
 * Definitions that should be enabled given the suspension state; the rest stay
 * registered but disabled.
 */
export function shortcutDefinitionsForState(
  suspended: boolean,
  activeWhileSuspended?: ShortcutActionId,
) {
  const bindable = SHORTCUT_DEFINITIONS.filter((definition) => !definition.boundInEditor);
  if (!suspended) {
    return bindable;
  }
  return activeWhileSuspended
    ? bindable.filter((definition) => definition.id === activeWhileSuspended)
    : [];
}

/**
 * Headless binder for app-wide shortcuts. Definitions live in
 * `definitions.ts`; user overrides come from workspace settings and rebind
 * live when they change. Adding a shortcut means adding a definition there
 * and an action here — no new listeners or components.
 */
export function WorkspaceShortcuts({
  store,
  actions,
  route,
  suspended = false,
  activeWhileSuspended,
}: Props) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const overrides = useRendererSelector(store, selectShortcutOverrides, sameShortcutOverrides);
  const conditions = useRendererSelector(store, selectShortcutConditions, sameShortcutConditions);
  const holdKey = useRendererSelector(store, selectQuitHoldKey);
  const routeRef = useRef(route);
  routeRef.current = route;

  const shortcutMap = useMemo(() => {
    const map: ShortcutMap = {};
    if (holdKey !== null) {
      map["quitApp:hold"] = {
        keys: holdKey,
        handler: (event) => armQuitHold(event, () => actionsRef.current[QUIT_ACTION_ID]()),
        options: {
          description: "Hold to quit",
          preventDefault: true,
          except: shortcutExcept(shortcutDefinition(QUIT_ACTION_ID), holdWorksWhileTyping(holdKey)),
        },
      };
    }
    for (const definition of SHORTCUT_DEFINITIONS) {
      if (definition.boundInEditor) {
        continue;
      }
      function handler() {
        actionsRef.current[definition.id]();
      }
      const keys = effectiveShortcutKeys(definition, overrides);
      if (
        overrides[definition.id] !== null &&
        !shortcutShadowedByQuit(definition, keys, overrides)
      ) {
        map[definition.id] = {
          keys,
          handler,
          options: {
            description: definition.description ?? definition.label,
            preventDefault: true,
            except: bindingExcept(
              definition,
              shortcutWorksWhileTyping(definition, conditions, keys),
              conditions,
              routeRef,
            ),
            scopes: definition.scopes,
          },
        };
      }
      if (
        definition.secondaryKeys &&
        overrides[definition.id] !== null &&
        !shortcutShadowedByQuit(definition, definition.secondaryKeys, overrides)
      ) {
        map[`${definition.id}:secondary`] = {
          keys: definition.secondaryKeys,
          handler,
          options: {
            description: definition.description ?? definition.label,
            preventDefault: true,
            except: bindingExcept(
              definition,
              secondaryWorksWhileTyping(definition, conditions),
              conditions,
              routeRef,
            ),
            scopes: definition.scopes,
            ...sequenceHandlerOptions(definition.secondaryKeys),
          },
        };
      }
    }
    return map;
  }, [conditions, holdKey, overrides]);

  useEffect(() => cancelQuitHold, [holdKey]);

  const noteFocused = useNoteFocusScope();
  const tabsEnabled = useRendererSelector(store, selectTabsEnabled);
  const splitActive = useRendererSelector(store, selectSplitActive);
  const activeScopes = useMemo(
    () => activeShortcutScopes(route, noteFocused, tabsEnabled, splitActive),
    [route, noteFocused, tabsEnabled, splitActive],
  );
  const isScopeSeparated = useMemo(() => scopeSeparatedConflicts(overrides), [overrides]);
  const handleConflict = useCallback(
    (conflict: RegistryShortcutConflict) => {
      if (isScopeSeparated(conflict.combo, conflict.existingCombo)) {
        return;
      }
      console.warn(
        `[useShortcut] Conflict detected (${conflict.reason}) between "${conflict.combo}" and "${conflict.existingCombo}"`,
      );
    },
    [isScopeSeparated],
  );

  useEffect(() => trackSequencePresses(window), []);

  const results = useShortcutMap(shortcutMap, {
    activeScopes,
    ignoreInputs: false,
    onConflict: handleConflict,
  });

  useEffect(() => {
    const activeScopeSet = new Set(activeScopes);
    const candidates = shortcutDefinitionsForState(suspended, activeWhileSuspended).flatMap(
      (definition) => {
        const keys = effectiveShortcutKeys(definition, overrides);
        return overrides[definition.id] === null ||
          shortcutShadowedByQuit(definition, keys, overrides) ||
          !shortcutScopesActive(definition, activeScopeSet)
          ? []
          : [
              {
                keys,
                except: bindingExcept(
                  definition,
                  shortcutWorksWhileTyping(definition, conditions, keys),
                  conditions,
                  routeRef,
                ),
                id: definition.id,
              },
            ];
      },
    );
    function handlePhysicalShortcut(event: KeyboardEvent) {
      for (const { id, keys, except } of candidates) {
        if (!shortcutMatchesPhysicalKey(event, keys) || except?.(event)) {
          continue;
        }
        event.preventDefault();
        actionsRef.current[id]();
        return;
      }
    }
    window.addEventListener("keydown", handlePhysicalShortcut);
    return () => window.removeEventListener("keydown", handlePhysicalShortcut);
  }, [activeScopes, activeWhileSuspended, conditions, overrides, suspended]);

  useEffect(() => {
    const activeScopeSet = new Set(activeScopes);
    const active = new Set<string>(
      shortcutDefinitionsForState(suspended, activeWhileSuspended)
        .filter((definition) => shortcutScopesActive(definition, activeScopeSet))
        .map((definition) => definition.id),
    );
    for (const [id, result] of Object.entries(results)) {
      if (active.has(id.replace(/:(secondary|hold)$/, ""))) {
        result.enable();
      } else {
        result.disable();
      }
    }
  }, [results, shortcutMap, suspended, activeWhileSuspended, activeScopes]);

  return null;
}
