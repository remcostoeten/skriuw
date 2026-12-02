import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { repositoryPath } from "../../../../../support/paths";

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const features = repositoryPath("apps/workspace/src/features");

test("module boundaries: journal does not import calendar", () => {
  for (const path of sources(join(features, "journal"))) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /features\/calendar/, path);
  }
});

test("the calendar loads statically", () => {
  for (const path of sources(join(features, "calendar"))) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /lazy\(|import\(/, path);
  }
});
