import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import {
  savedQueries,
  withSavedQuery,
  type SavedQueryKey,
} from "@skriuw/renderer-core/search/saved-queries";
import { commitOperations } from "@/store/commit";
import type { RendererStore } from "@skriuw/renderer-core/store/types";

async function writeSaved(
  store: RendererStore,
  key: SavedQueryKey,
  query: string,
  saved: boolean,
): Promise<void> {
  const settings = store.getState().settings;
  const next = withSavedQuery(savedQueries(settings, key), query, saved);
  if (next === null) return;
  await commitOperations(store, [
    { type: "update_settings", settings: { ...settings, [key]: next } },
  ]);
}

/** Reads bounded, portable sidebar query preferences. */
export function savedSearches(settings: WorkspaceSettings): readonly string[] {
  return savedQueries(settings, "savedSearches");
}

/** Adds or removes a query while preserving the other workspace preferences. */
export function setSearchSaved(store: RendererStore, query: string, saved: boolean): Promise<void> {
  return writeSaved(store, "savedSearches", query, saved);
}

/** The tasks view's saved filter texts. */
export function savedTaskFilters(settings: WorkspaceSettings): readonly string[] {
  return savedQueries(settings, "savedTaskFilters");
}

export function setTaskFilterSaved(
  store: RendererStore,
  query: string,
  saved: boolean,
): Promise<void> {
  return writeSaved(store, "savedTaskFilters", query, saved);
}
