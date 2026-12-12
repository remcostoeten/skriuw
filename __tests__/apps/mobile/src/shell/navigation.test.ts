import assert from "node:assert/strict";
import { test } from "vitest";
import {
  backHref,
  folderHref,
  noteHref,
  originHref,
  returnHref,
  searchHref,
  tabForScreen,
} from "@/shell/navigation";

function paramsOf(href: string): Record<string, string> {
  return Object.fromEntries(new URL(href, "skriuw://app").searchParams);
}

test("a note goes back to the screen it was opened from and lights that tab", () => {
  for (const [from, tab] of [
    ["/", "home"],
    ["/tags", "home"],
    [folderHref("folder 1&2"), "home"],
    ["/journal?day=2026-12-01", "journal"],
    ["/tasks", "tasks"],
    [searchHref("100% #tag & $person"), "search"],
  ] as const) {
    const params = paramsOf(noteHref(from));
    assert.equal(backHref("/note", params, null), from);
    assert.equal(tabForScreen("/note", params), tab);
  }
});

test("a note opened over another note keeps the first one's origin", () => {
  const params = paramsOf(noteHref("/tasks"));
  assert.equal(originHref("/note", params), "/tasks");
});

test("an unknown origin falls back to Home instead of leaving the reader stuck", () => {
  assert.equal(returnHref(undefined), "/");
  assert.equal(returnHref("https://example.com"), "/");
  assert.equal(returnHref("/note?from=/note"), "/");
});

test("a folder goes up to its parent, and the library goes up to Home", () => {
  assert.equal(backHref("/folder", { id: "child" }, "parent"), "/folder?id=parent");
  assert.equal(backHref("/folder", { id: "top" }, null), "/");
  assert.equal(backHref("/tags", {}, null), "/");
  assert.equal(backHref("/trash", {}, null), "/");
});

test("a tab has nothing to go back to", () => {
  for (const path of ["/", "/journal", "/tasks", "/search"]) {
    assert.equal(backHref(path, {}, null), null);
  }
});

test("the origin keeps the folder, the journal day and the search query", () => {
  assert.equal(originHref("/folder", { id: "a" }), "/folder?id=a");
  assert.equal(
    originHref("/journal", { day: "2026-12-01", capture: "1" }),
    "/journal?day=2026-12-01",
  );
  assert.equal(originHref("/search", { q: "release" }), "/search?q=release");
  assert.equal(originHref("/search", {}), "/search");
});
