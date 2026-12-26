import assert from "node:assert/strict";
import { test } from "vitest";
import {
  savedQueries,
  withSavedQuery,
} from "../../../../../packages/renderer-core/src/search/saved-queries";

test("saving trims, and an unchanged list reports nothing to write", () => {
  assert.deepEqual(withSavedQuery(["tag:work"], "  is:done ", true), ["tag:work", "is:done"]);
  assert.equal(withSavedQuery(["tag:work"], "tag:work", true), null);
  assert.deepEqual(withSavedQuery(["tag:work"], "tag:work", false), []);
  assert.throws(() => withSavedQuery([], "   ", true), /1-512/);
});

test("a stored value that is not a list of queries is refused", () => {
  assert.throws(() => savedQueries({ savedSearches: [""] } as never, "savedSearches"), /invalid/);
  assert.deepEqual(savedQueries({} as never, "savedSearches"), []);
});
