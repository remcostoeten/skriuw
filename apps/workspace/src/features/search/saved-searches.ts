import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import {
  SAVED_SEARCH_LIMIT,
  SAVED_SEARCH_MAX_LENGTH,
  SavedQueryError,
  savedQueries,
  withSavedQuery,
  type SavedQueryKey,
  type SavedQueryProblem,
} from "@skriuw/renderer-core/search/saved-queries";
import { t } from "@/shared/i18n/translate";
import { commitOperations } from "@/store/commit";
import type { RendererStore } from "@skriuw/renderer-core/store/types";

function problemText(problem: SavedQueryProblem): string {
  if (problem === "invalid") return t("search.savedInvalid");
  if (problem === "length") return t("search.savedLength", { max: SAVED_SEARCH_MAX_LENGTH });
  return t("search.savedFull", { limit: SAVED_SEARCH_LIMIT });
}

function translated<TResult>(read: () => TResult): TResult {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof SavedQueryError)) throw error;
    throw new Error(problemText(error.problem), { cause: error });
  }
}

async function writeSaved(
  store: RendererStore,
  key: SavedQueryKey,
  query: string,
  saved: boolean,
): Promise<void> {
  const settings = store.getState().settings;
  const next = translated(() => withSavedQuery(savedQueries(settings, key), query, saved));
  if (next === null) return;
  await commitOperations(store, [
    { type: "update_settings", settings: { ...settings, [key]: next } },
  ]);
}

/** Reads bounded, portable sidebar query preferences. */
export function savedSearches(settings: WorkspaceSettings): readonly string[] {
  return translated(() => savedQueries(settings, "savedSearches"));
}

/** Adds or removes a query while preserving the other workspace preferences. */
export function setSearchSaved(store: RendererStore, query: string, saved: boolean): Promise<void> {
  return writeSaved(store, "savedSearches", query, saved);
}

/** The tasks view's saved filter texts. */
export function savedTaskFilters(settings: WorkspaceSettings): readonly string[] {
  return translated(() => savedQueries(settings, "savedTaskFilters"));
}

export function setTaskFilterSaved(
  store: RendererStore,
  query: string,
  saved: boolean,
): Promise<void> {
  return writeSaved(store, "savedTaskFilters", query, saved);
}
