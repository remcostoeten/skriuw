import { t } from "@/shared/i18n/translate";
import { parseShortcut } from "@remcostoeten/use-shortcut/parser";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { isKeySequence, shortcutScopeList, shortcutScopesActive } from "./bindings";
import { SHORTCUT_DEFINITIONS } from "./definitions";
import type { ShortcutActionId, ShortcutDefinition } from "./definitions";
import { activeShortcutScopes } from "./shortcut-scopes";

const CONDITIONS_SETTING = "shortcutConditions";

export type ShortcutCondition = {
  routes?: readonly AppRoute[];
  whileTyping?: boolean;
};

export type ShortcutConditions = Partial<Record<ShortcutActionId, ShortcutCondition>>;

const ROUTE_LABELS: Record<AppRoute, string> = {
  get notes() {
    return t("navigation.notes");
  },
  get journal() {
    return t("navigation.journal");
  },
  get calendar() {
    return t("navigation.calendar");
  },
  get tasks() {
    return t("navigation.tasks");
  },
  get tags() {
    return t("navigation.tags");
  },
  get people() {
    return t("navigation.people");
  },
  get database() {
    return t("navigation.database");
  },
  get media() {
    return t("settingsShortcuts.screenMedia");
  },
  get graph() {
    return t("navigation.graph");
  },
  get history() {
    return t("settingsShortcuts.screenHistory");
  },
  get trash() {
    return t("navigation.trash");
  },
  get "prompt-playground"() {
    return t("navigation.promptPlayground");
  },
};

export const SHORTCUT_ROUTES = Object.keys(ROUTE_LABELS) as readonly AppRoute[];

const ROUTE_SCOPE_SETS: ReadonlyMap<AppRoute, ReadonlySet<string>> = new Map(
  SHORTCUT_ROUTES.map((route) => [route, new Set(activeShortcutScopes(route, true, true, true))]),
);

const ROUTE_SCOPES: ReadonlySet<string> = new Set(
  [...ROUTE_SCOPE_SETS.values()].flatMap((scopes) => [...scopes]),
);

const LAYERED_SCOPES: ReadonlySet<string> = new Set(["drawing"]);

const SURFACE_LABELS: Record<string, string> = {
  get drawing() {
    return t("settingsShortcuts.stateDrawing");
  },
  get "note-focus"() {
    return t("settingsShortcuts.stateEditorFocused");
  },
  get tabs() {
    return t("settingsShortcuts.stateTabs");
  },
  get split() {
    return t("settingsShortcuts.stateSplit");
  },
  get "sidebar-route"() {
    return t("settingsShortcuts.stateSidebar");
  },
};

/**
 * @name shortcutRouteLabel
 * @description The name of a route as the shortcut settings show it.
 *
 * @example
 * const label = shortcutRouteLabel("journal");
 */
export function shortcutRouteLabel(route: AppRoute): string {
  return ROUTE_LABELS[route];
}

/**
 * @name shortcutTakesPrecedence
 * @description Whether a binding lives on a layered surface, like the drawing
 * overlay, that claims its keys before window bindings see them. Such a binding
 * may share a combo with a window binding: it wins while its surface is active.
 *
 * @example
 * const layered = shortcutTakesPrecedence(shortcutDefinition("drawEraser"));
 */
export function shortcutTakesPrecedence(definition: ShortcutDefinition): boolean {
  return shortcutScopeList(definition).some((scope) => LAYERED_SCOPES.has(scope));
}

function surfaceScopes(definition: ShortcutDefinition): readonly string[] {
  return [...shortcutScopeList(definition), ...(definition.allScopes ?? [])].filter(
    (scope) => !ROUTE_SCOPES.has(scope),
  );
}

/**
 * @name shortcutDefaultRoutes
 * @description The routes a binding can fire on with its built-in scopes,
 * before any user condition. Scopes no route sets, like `drawing`, count as
 * possible everywhere.
 *
 * @example
 * const routes = shortcutDefaultRoutes(shortcutDefinition("journalToday"));
 */
export function shortcutDefaultRoutes(definition: ShortcutDefinition): readonly AppRoute[] {
  const surfaces = surfaceScopes(definition);
  return SHORTCUT_ROUTES.filter((route) => {
    const scopes = ROUTE_SCOPE_SETS.get(route) ?? new Set<string>();
    return shortcutScopesActive(definition, new Set([...scopes, ...surfaces]));
  });
}

/**
 * @name shortcutConditionEditable
 * @description Whether the user may change when a binding fires. Bindings on
 * an editor surface, like the drawing tools, keep the surface's own condition.
 *
 * @example
 * if (shortcutConditionEditable(definition)) {
 *   showConditionEditor();
 * }
 */
export function shortcutConditionEditable(definition: ShortcutDefinition): boolean {
  return definition.boundInEditor !== true;
}

/**
 * @name shortcutRoutes
 * @description The routes a binding fires on: its built-in reach, narrowed by
 * the user's condition when one is set and editable.
 *
 * @example
 * const routes = shortcutRoutes(definition, conditions);
 */
export function shortcutRoutes(
  definition: ShortcutDefinition,
  conditions: ShortcutConditions,
): readonly AppRoute[] {
  const reach = shortcutDefaultRoutes(definition);
  const chosen = shortcutConditionEditable(definition)
    ? conditions[definition.id]?.routes
    : undefined;
  return chosen === undefined ? reach : reach.filter((route) => chosen.includes(route));
}

/**
 * @name comboCanFireWhileTyping
 * @description Whether a combo may fire with the caret in a text field. Plain
 * keys never do, because they would eat typed characters.
 *
 * @example
 * comboCanFireWhileTyping("mod+k");
 */
export function comboCanFireWhileTyping(keys: string): boolean {
  if (keys.trim().length === 0 || isKeySequence(keys)) {
    return false;
  }
  const { modifiers } = parseShortcut(keys);
  return modifiers.ctrl || modifiers.meta || modifiers.alt;
}

/**
 * @name shortcutWorksWhileTyping
 * @description Whether a binding fires while typing: the user's choice when
 * set, the definition's default otherwise, and never for a plain key.
 *
 * @example
 * const typing = shortcutWorksWhileTyping(definition, conditions, keys);
 */
export function shortcutWorksWhileTyping(
  definition: ShortcutDefinition,
  conditions: ShortcutConditions,
  keys: string,
): boolean {
  const chosen = shortcutConditionEditable(definition)
    ? conditions[definition.id]?.whileTyping
    : undefined;
  const wanted = chosen ?? definition.worksWhileTyping === true;
  if (!wanted) {
    return false;
  }
  return chosen === undefined || comboCanFireWhileTyping(keys);
}

/**
 * @name shortcutRouteGate
 * @description A predicate that is true when the binding must stay silent on
 * `route`, or null when the user did not narrow its routes. Binders call it on
 * every keypress with the live route.
 *
 * @example
 * const silent = shortcutRouteGate(definition, conditions)?.(route) ?? false;
 */
export function shortcutRouteGate(
  definition: ShortcutDefinition,
  conditions: ShortcutConditions,
): ((route: AppRoute) => boolean) | null {
  if (!shortcutConditionEditable(definition) || conditions[definition.id]?.routes === undefined) {
    return null;
  }
  const routes = new Set(shortcutRoutes(definition, conditions));
  return (route) => !routes.has(route);
}

/**
 * @name shortcutConditionLabel
 * @description When a binding fires, in a few words: its surface, its routes
 * unless it works everywhere, and whether typing silences it.
 *
 * @example
 * const when = shortcutConditionLabel(definition, conditions, keys);
 */
export function shortcutConditionLabel(
  definition: ShortcutDefinition,
  conditions: ShortcutConditions,
  keys: string,
): string {
  const parts: string[] = [];
  for (const scope of surfaceScopes(definition)) {
    const label = SURFACE_LABELS[scope];
    if (label && !parts.includes(label)) {
      parts.push(label);
    }
  }
  if (!shortcutTakesPrecedence(definition)) {
    const routes = shortcutRoutes(definition, conditions);
    if (routes.length === 0) {
      parts.push(t("settingsShortcuts.nowhere"));
    } else if (routes.length < SHORTCUT_ROUTES.length) {
      parts.push(routes.map(shortcutRouteLabel).join(", "));
    }
  }
  if (parts.length === 0) {
    parts.push(
      definition.boundInEditor
        ? t("settingsShortcuts.inEditor")
        : t("settingsShortcuts.everywhere"),
    );
  }
  if (!definition.boundInEditor && !shortcutWorksWhileTyping(definition, conditions, keys)) {
    parts.push(t("settingsShortcuts.notWhileTyping"));
  }
  return parts.join(" · ");
}

function parseCondition(raw: unknown): ShortcutCondition | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const condition: { routes?: AppRoute[]; whileTyping?: boolean } = {};
  if (Array.isArray(record.routes)) {
    condition.routes = record.routes.filter((route): route is AppRoute =>
      SHORTCUT_ROUTES.includes(route as AppRoute),
    );
  }
  if (typeof record.whileTyping === "boolean") {
    condition.whileTyping = record.whileTyping;
  }
  return condition.routes === undefined && condition.whileTyping === undefined ? null : condition;
}

const conditionsBySettings = new WeakMap<WorkspaceSettings, ShortcutConditions>();

/**
 * @name shortcutConditionsFromSettings
 * @description The validated user conditions, keyed by action. Unknown actions,
 * unknown routes and malformed entries are dropped. Shared per settings object,
 * so callers must not mutate it.
 *
 * @example
 * const conditions = shortcutConditionsFromSettings(state.settings);
 */
export function shortcutConditionsFromSettings(settings: WorkspaceSettings): ShortcutConditions {
  const cached = conditionsBySettings.get(settings);
  if (cached) {
    return cached;
  }
  const raw = settings[CONDITIONS_SETTING];
  const conditions: ShortcutConditions = {};
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    for (const definition of SHORTCUT_DEFINITIONS) {
      const condition = parseCondition((raw as Record<string, unknown>)[definition.id]);
      if (condition) {
        conditions[definition.id] = condition;
      }
    }
  }
  conditionsBySettings.set(settings, conditions);
  return conditions;
}

/**
 * @name selectShortcutConditions
 * @description Store selector for the user's shortcut conditions. Pair it with
 * `sameShortcutConditions`.
 *
 * @example
 * const conditions = useRendererSelector(store, selectShortcutConditions, sameShortcutConditions);
 */
export function selectShortcutConditions(
  state: Pick<RendererState, "settings">,
): ShortcutConditions {
  return shortcutConditionsFromSettings(state.settings);
}

function sameCondition(left: ShortcutCondition | undefined, right: ShortcutCondition | undefined) {
  if (left === right) {
    return true;
  }
  if (!left || !right || left.whileTyping !== right.whileTyping) {
    return false;
  }
  const leftRoutes = left.routes ?? null;
  const rightRoutes = right.routes ?? null;
  if (leftRoutes === null || rightRoutes === null) {
    return leftRoutes === rightRoutes;
  }
  return (
    leftRoutes.length === rightRoutes.length &&
    leftRoutes.every((route) => rightRoutes.includes(route))
  );
}

/**
 * @name sameShortcutConditions
 * @description Whether two condition maps narrow every action the same way.
 *
 * @example
 * sameShortcutConditions(previous, next);
 */
export function sameShortcutConditions(
  left: ShortcutConditions,
  right: ShortcutConditions,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]) as Set<ShortcutActionId>;
  return [...keys].every((key) => sameCondition(left[key], right[key]));
}

/**
 * @name changeShortcutCondition
 * @description Returns settings with an action's condition replaced, or
 * removed when `condition` is null. A route list equal to the built-in reach is
 * stored as no route narrowing.
 *
 * @example
 * updateSettings(store, changeShortcutCondition(settings, "goToTasks", { routes: ["notes"] }));
 */
export function changeShortcutCondition(
  settings: WorkspaceSettings,
  definition: ShortcutDefinition,
  condition: ShortcutCondition | null,
): WorkspaceSettings {
  const raw = settings[CONDITIONS_SETTING];
  const current =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const { [definition.id]: _previous, ...rest } = current;
  if (condition === null) {
    return { ...settings, [CONDITIONS_SETTING]: rest };
  }
  const reach = shortcutDefaultRoutes(definition);
  const routes =
    condition.routes === undefined ||
    (condition.routes.length === reach.length &&
      reach.every((route) => condition.routes?.includes(route)))
      ? undefined
      : reach.filter((route) => condition.routes?.includes(route));
  const whileTyping =
    condition.whileTyping === undefined ||
    condition.whileTyping === (definition.worksWhileTyping === true)
      ? undefined
      : condition.whileTyping;
  if (routes === undefined && whileTyping === undefined) {
    return { ...settings, [CONDITIONS_SETTING]: rest };
  }
  return {
    ...settings,
    [CONDITIONS_SETTING]: {
      ...rest,
      [definition.id]: {
        ...(routes === undefined ? {} : { routes }),
        ...(whileTyping === undefined ? {} : { whileTyping }),
      },
    },
  };
}
