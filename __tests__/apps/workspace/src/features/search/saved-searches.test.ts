import assert from "node:assert/strict";
import { test } from "vitest";
import { savedSearches, savedTaskFilters } from "@/features/search/saved-searches";
import { fixtureSettings } from "../references/fixtures";

test("saved queries preserve relationship syntax through serialization", () => {
  const queries = ['#"design system" $Ada planning', "\\#literal"];
  const settings = { ...fixtureSettings(), savedSearches: queries };
  assert.deepEqual(savedSearches(JSON.parse(JSON.stringify(settings))), queries);
  assert.deepEqual(savedSearches(fixtureSettings()), []);
});

test("saved search preference rejects malformed and unbounded input", () => {
  for (const invalid of [null, "query", [42], [" "], ["x".repeat(513)], Array(101).fill("query")]) {
    assert.throws(() => savedSearches({ ...fixtureSettings(), savedSearches: invalid }), /invalid/);
  }
});

test("task filters are stored apart from sidebar searches", () => {
  const settings = { savedSearches: ["#design"], savedTaskFilters: ["garage"] };
  const workspace = settings as unknown as Parameters<typeof savedTaskFilters>[0];
  assert.deepEqual(savedTaskFilters(workspace), ["garage"]);
  assert.deepEqual(savedSearches(workspace), ["#design"]);
});
