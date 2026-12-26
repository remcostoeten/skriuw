import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import { commitOperations } from "@/store/commit";
import type { RendererStore } from "@skriuw/renderer-core/store/types";

type SavedQueryKey = "savedSearches" | "savedTaskFilters";

function readSaved(settings: WorkspaceSettings, key: SavedQueryKey): readonly string[] {
  const value = settings[key];
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some(
      (query) => typeof query !== "string" || query.trim().length === 0 || query.length > 512,
    )
  ) {
    throw new Error("Saved searches are invalid. Restore a verified workspace backup.");
  }
  return value as string[];
}

async function writeSaved(
  store: RendererStore,
  key: SavedQueryKey,
  query: string,
  saved: boolean,
): Promise<void> {
  const normalized = query.trim();
  if (!normalized || normalized.length > 512) throw new Error("Search must be 1-512 characters.");
  const settings = store.getState().settings;
  const current = readSaved(settings, key);
  if (current.includes(normalized) === saved) return;
  const next = saved ? [...current, normalized] : current.filter((entry) => entry !== normalized);
  if (next.length > 100)
    throw new Error("Remove a saved search before adding another (limit: 100).");
  await commitOperations(store, [
    { type: "update_settings", settings: { ...settings, [key]: next } },
  ]);
}

/** Reads bounded, portable sidebar query preferences. */
export function savedSearches(settings: WorkspaceSettings): readonly string[] {
  return readSaved(settings, "savedSearches");
}

/** Adds or removes a query while preserving the other workspace preferences. */
export function setSearchSaved(store: RendererStore, query: string, saved: boolean): Promise<void> {
  return writeSaved(store, "savedSearches", query, saved);
}

/** The tasks view's saved filter texts. */
export function savedTaskFilters(settings: WorkspaceSettings): readonly string[] {
  return readSaved(settings, "savedTaskFilters");
}

export function setTaskFilterSaved(
  store: RendererStore,
  query: string,
  saved: boolean,
): Promise<void> {
  return writeSaved(store, "savedTaskFilters", query, saved);
}
