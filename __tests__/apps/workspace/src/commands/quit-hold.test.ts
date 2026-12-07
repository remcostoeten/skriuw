import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { armQuitHold, cancelQuitHold } from "@/commands/quit-hold";

function fakeTarget() {
  const target = new EventTarget();
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    press(code: string) {
      const event = new Event("keydown") as Event & { code: string };
      event.code = code;
      target.dispatchEvent(event);
    },
    release() {
      target.dispatchEvent(new Event("keyup"));
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cancelQuitHold();
  vi.useRealTimers();
});

test("holding the key for the full time quits once", () => {
  const target = fakeTarget();
  let quits = 0;
  armQuitHold({ code: "KeyQ" }, () => (quits += 1), target as unknown as Window, 2000);
  target.press("KeyQ");
  armQuitHold({ code: "KeyQ" }, () => (quits += 1), target as unknown as Window, 2000);
  vi.advanceTimersByTime(1999);
  assert.equal(quits, 0);
  vi.advanceTimersByTime(1);
  assert.equal(quits, 1);
  vi.advanceTimersByTime(5000);
  assert.equal(quits, 1);
});

test("releasing early or pressing another key cancels", () => {
  const target = fakeTarget();
  let quits = 0;
  armQuitHold({ code: "KeyQ" }, () => (quits += 1), target as unknown as Window, 2000);
  vi.advanceTimersByTime(1000);
  target.release();
  vi.advanceTimersByTime(5000);
  assert.equal(quits, 0);

  armQuitHold({ code: "KeyQ" }, () => (quits += 1), target as unknown as Window, 2000);
  target.press("KeyW");
  vi.advanceTimersByTime(5000);
  assert.equal(quits, 0);
});
