import { JOURNAL_DAY_PARAM } from "../features/journal/navigation";

export const HOME_PATH = "/";
export const NOTE_PATH = "/note";
export const FOLDER_PATH = "/folder";
export const SEARCH_PATH = "/search";
export const FROM_PARAM = "from";
export const FOLDER_PARAM = "id";
export const QUERY_PARAM = "q";

export type ShellTab = "home" | "journal" | "tasks" | "search";
export type RouteParams = Readonly<Record<string, string | string[] | undefined>>;

const LIBRARY_PATHS = ["/tags", "/people", "/trash"];
const RETURN_PATHS = [HOME_PATH, "/journal", "/tasks", SEARCH_PATH, FOLDER_PATH, ...LIBRARY_PATHS];

function pathOf(href: string): string {
  return href.split("?", 1)[0] ?? HOME_PATH;
}

/**
 * @name firstParam
 * @description The one value a route parameter carries, or null when it is
 * absent.
 *
 * @example
 * firstParam(["a", "b"]); // "a"
 */
export function firstParam(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/**
 * @name returnHref
 * @description Where a note goes back to. Anything that is not a screen of the
 * shell becomes Home, so a malformed link still has a way back.
 *
 * @example
 * returnHref("/tasks"); // "/tasks"
 * returnHref("https://example.com"); // "/"
 */
export function returnHref(from: string | string[] | undefined): string {
  const href = firstParam(from);
  return href !== null && RETURN_PATHS.includes(pathOf(href)) ? href : HOME_PATH;
}

/**
 * @name noteHref
 * @description The address of the open note, remembering the screen it was
 * opened from.
 *
 * @example
 * noteHref("/tasks"); // "/note?from=%2Ftasks"
 */
export function noteHref(from: string): string {
  return `${NOTE_PATH}?${FROM_PARAM}=${encodeURIComponent(from)}`;
}

/**
 * @name folderHref
 * @description The address of a folder's screen.
 *
 * @example
 * folderHref("folder-1"); // "/folder?id=folder-1"
 */
export function folderHref(id: string): string {
  return `${FOLDER_PATH}?${FOLDER_PARAM}=${encodeURIComponent(id)}`;
}

/**
 * @name searchHref
 * @description The address of search, with the query it was left on.
 *
 * @example
 * searchHref("release"); // "/search?q=release"
 */
export function searchHref(query: string): string {
  return query.trim().length === 0
    ? SEARCH_PATH
    : `${SEARCH_PATH}?${QUERY_PARAM}=${encodeURIComponent(query)}`;
}

/**
 * @name originHref
 * @description The screen a note opened from here should return to. A note
 * opened over another note keeps the first one's origin.
 *
 * @example
 * originHref("/journal", { day: "2026-12-01" }); // "/journal?day=2026-12-01"
 */
export function originHref(path: string, params: RouteParams): string {
  if (path === NOTE_PATH) return returnHref(params[FROM_PARAM]);
  if (path === FOLDER_PATH) {
    const id = firstParam(params[FOLDER_PARAM]);
    return id === null ? HOME_PATH : folderHref(id);
  }
  if (path === SEARCH_PATH) return searchHref(firstParam(params[QUERY_PARAM]) ?? "");
  const day = path === "/journal" ? firstParam(params[JOURNAL_DAY_PARAM]) : null;
  return day === null
    ? returnHref(path)
    : `${path}?${JOURNAL_DAY_PARAM}=${encodeURIComponent(day)}`;
}

/**
 * @name backHref
 * @description The screen back leads to, or null on a tab, where back leaves
 * the application. A folder goes up to the folder that holds it.
 *
 * @example
 * backHref("/tags", {}, null); // "/"
 * backHref("/tasks", {}, null); // null
 */
export function backHref(
  path: string,
  params: RouteParams,
  parentFolderId: string | null,
): string | null {
  if (path === NOTE_PATH) return returnHref(params[FROM_PARAM]);
  if (path === FOLDER_PATH) {
    return parentFolderId === null ? HOME_PATH : folderHref(parentFolderId);
  }
  return LIBRARY_PATHS.includes(path) ? HOME_PATH : null;
}

/**
 * @name tabForScreen
 * @description The tab that stays lit on a screen. A note belongs to the tab
 * it was opened from.
 *
 * @example
 * tabForScreen("/note", { from: "/tasks" }); // "tasks"
 */
export function tabForScreen(path: string, params: RouteParams): ShellTab {
  const shown = path === NOTE_PATH ? pathOf(returnHref(params[FROM_PARAM])) : path;
  switch (shown) {
    case "/journal":
      return "journal";
    case "/tasks":
      return "tasks";
    case SEARCH_PATH:
      return "search";
    default:
      return "home";
  }
}
