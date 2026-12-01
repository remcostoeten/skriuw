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

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the view falls back to the wall for nothing or an unknown value", async () => {
  installStorage({ "skriuw.media-view": "carousel" });
  const { mediaViewMode } = await import("@/features/media/view-mode");
  assert.equal(mediaViewMode(), "wall");
});

test("the stored view is restored", async () => {
  installStorage({ "skriuw.media-view": "context" });
  const { mediaViewMode } = await import("@/features/media/view-mode");
  assert.equal(mediaViewMode(), "context");
});

test("switching persists the view and tells subscribers once per change", async () => {
  const values = installStorage();
  const { setMediaViewMode, subscribeMediaViewMode } = await import("@/features/media/view-mode");
  const listener = vi.fn();
  const unsubscribe = subscribeMediaViewMode(listener);
  setMediaViewMode("desk");
  setMediaViewMode("desk");
  assert.equal(values.get("skriuw.media-view"), "desk");
  assert.equal(listener.mock.calls.length, 1);
  unsubscribe();
  setMediaViewMode("wall");
  assert.equal(listener.mock.calls.length, 1);
});

test("an add request reaches only mounted listeners", async () => {
  installStorage();
  const { requestMediaAdd, subscribeMediaAdd } = await import("@/features/media/view-mode");
  const listener = vi.fn();
  const unsubscribe = subscribeMediaAdd(listener);
  requestMediaAdd();
  unsubscribe();
  requestMediaAdd();
  assert.equal(listener.mock.calls.length, 1);
});
