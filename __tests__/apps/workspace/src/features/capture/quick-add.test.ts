import assert from "node:assert/strict";
import { test } from "vitest";
import { quickAddTask } from "@/features/capture/quick-add";

test("captured text becomes a standalone open task", () => {
  const task = quickAddTask("  Call\n  Sam ", "task-1", 7);
  assert.equal(task?.title, "Call Sam");
  assert.equal(task?.status, "todo");
  assert.equal(task?.source, null);
  assert.equal(quickAddTask("   ", "task-2", 7), null);
});

test("an overlong title is cut on a character boundary", () => {
  const task = quickAddTask("é".repeat(400), "task-1", 7);
  assert.equal(task?.title, "é".repeat(256));
});
