import { routeHasSidebar } from "@skriuw/renderer-core/route/app-route";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";

/**
 * Scopes active for a route. Each mirrors the route gate on the command behind
 * the binding, so a key never fires into a command that would refuse it:
 * `notes-route` and `sidebar-route` match `onNotesRoute` and `onSidebarRoute`
 * in the command table, `tags-route` gates keys that only make sense inside the
 * tag manager, and `journal`, `calendar` and `media` gate their plain keys so
 * they never steal a character anywhere else. The calendar keeps the journal's
 * stepping keys.
 */
function activeScopesForRoute(route: AppRoute): string[] {
  const scopes: string[] = [];
  if (route === "notes") {
    scopes.push("notes-route");
  }
  if (routeHasSidebar(route)) {
    scopes.push("sidebar-route");
  }
  if (route === "tags") {
    scopes.push("tags-route");
  }
  if (route === "journal") {
    scopes.push("journal");
  }
  if (route === "calendar") {
    scopes.push("calendar", "journal");
  }
  if (route === "media") {
    scopes.push("media");
  }
  return scopes;
}

/**
 * Every scope active right now. `tabs` gates the tab-strip management keys on the
 * tabbed workspace being on and `split` gates the directional pane keys on a
 * split existing, so with either off those keypresses never match and fall
 * through to whatever else claims them.
 */
export function activeShortcutScopes(
  route: AppRoute,
  noteFocused: boolean,
  tabsEnabled: boolean,
  splitActive: boolean,
): string[] {
  const scopes = activeScopesForRoute(route);
  if (noteFocused) {
    scopes.push("note-focus");
  }
  if (route !== "notes") {
    return scopes;
  }
  if (tabsEnabled) {
    scopes.push("tabs");
  }
  if (splitActive) {
    scopes.push("split");
  }
  return scopes;
}
