import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";

function installStorage(initial: Record<string, string> = {}): Map<string, string> {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  return values;
}

function loadModule() {
  return import("@/features/journal/view-mode");
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the view falls back to the page for nothing or an unknown value", async () => {
  installStorage({ "skriuw.journal-view": "ledger" });
  const { journalViewMode } = await loadModule();
  assert.equal(journalViewMode(), "page");
});

test("the stored view is restored", async () => {
  installStorage({ "skriuw.journal-view": "month" });
  const { journalViewMode } = await loadModule();
  assert.equal(journalViewMode(), "month");
});

test("switching persists the view and tells subscribers once per change", async () => {
  const values = installStorage();
  const { setJournalViewMode, subscribeJournalViewMode } = await loadModule();
  const listener = vi.fn();
  const unsubscribe = subscribeJournalViewMode(listener);
  setJournalViewMode("stream");
  setJournalViewMode("stream");
  assert.equal(values.get("skriuw.journal-view"), "stream");
  assert.equal(listener.mock.calls.length, 1);
  unsubscribe();
  setJournalViewMode("page");
  assert.equal(listener.mock.calls.length, 1);
});

test("the next view wraps from the last to the first", async () => {
  installStorage();
  const { nextJournalViewMode } = await loadModule();
  assert.equal(nextJournalViewMode("page"), "stream");
  assert.equal(nextJournalViewMode("stream"), "month");
  assert.equal(nextJournalViewMode("month"), "page");
});
