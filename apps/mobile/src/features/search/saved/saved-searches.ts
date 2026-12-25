import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import { savedQueries, withSavedQuery } from "@skriuw/renderer-core/search/saved-queries";
import { commitOperations, type WorkspaceSession } from "../../../bridge/commit";

export function savedSearches(settings: WorkspaceSettings): readonly string[] {
  return savedQueries(settings, "savedSearches");
}

export type SavedSearchView = {
  queries: readonly string[];
  error: string | null;
};

export function savedSearchView(settings: WorkspaceSettings): SavedSearchView {
  try {
    return { queries: savedSearches(settings), error: null };
  } catch (error) {
    return { queries: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export function savedSearchViewsEqual(left: SavedSearchView, right: SavedSearchView): boolean {
  return (
    left.error === right.error &&
    left.queries.length === right.queries.length &&
    left.queries.every((query, index) => query === right.queries[index])
  );
}

export async function setSearchSaved(
  session: WorkspaceSession,
  query: string,
  saved: boolean,
): Promise<void> {
  const settings = session.store.getState().settings;
  const next = withSavedQuery(savedSearches(settings), query, saved);
  if (next === null) return;
  await commitOperations(session, [
    { type: "update_settings", settings: { ...settings, savedSearches: next } },
  ]);
}
