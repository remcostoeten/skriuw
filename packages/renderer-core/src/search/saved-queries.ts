import type { WorkspaceSettings } from "../contracts/workspace";

export const SAVED_SEARCH_LIMIT = 100;

export const SAVED_SEARCH_MAX_LENGTH = 512;

export type SavedQueryKey = "savedSearches" | "savedTaskFilters";

export type SavedQueryProblem = "invalid" | "length" | "full";

export class SavedQueryError extends Error {
  readonly problem: SavedQueryProblem;

  constructor(problem: SavedQueryProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

/**
 * @name savedQueries
 * @description The saved query texts stored under one settings key. Throws when
 * the stored value is not a bounded list of non-empty strings.
 *
 * @example
 * savedQueries(store.getState().settings, "savedSearches");
 */
export function savedQueries(settings: WorkspaceSettings, key: SavedQueryKey): readonly string[] {
  const value = settings[key];
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > SAVED_SEARCH_LIMIT ||
    value.some(
      (query) =>
        typeof query !== "string" ||
        query.trim().length === 0 ||
        query.length > SAVED_SEARCH_MAX_LENGTH,
    )
  ) {
    throw new SavedQueryError(
      "invalid",
      "Saved searches are invalid. Restore a verified workspace backup.",
    );
  }
  return value as string[];
}

/**
 * @name withSavedQuery
 * @description The list after saving or removing one query, or null when it
 * already is that way. Throws for an empty or oversized query and a full list.
 *
 * @example
 * withSavedQuery(["tag:work"], "is:done", true); // ["tag:work", "is:done"]
 */
export function withSavedQuery(
  current: readonly string[],
  query: string,
  saved: boolean,
): string[] | null {
  const normalized = query.trim();
  if (normalized.length === 0 || normalized.length > SAVED_SEARCH_MAX_LENGTH) {
    throw new SavedQueryError(
      "length",
      `Search must contain 1-${SAVED_SEARCH_MAX_LENGTH} characters.`,
    );
  }
  if (current.includes(normalized) === saved) return null;
  const next = saved ? [...current, normalized] : current.filter((entry) => entry !== normalized);
  if (next.length > SAVED_SEARCH_LIMIT) {
    throw new SavedQueryError(
      "full",
      `Remove a saved search before adding another (limit: ${SAVED_SEARCH_LIMIT}).`,
    );
  }
  return next;
}
