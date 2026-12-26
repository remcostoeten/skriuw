import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceTask } from "@skriuw/renderer-core/contracts/workspace";
import { dueTaskReminders, isReminderTime } from "@skriuw/renderer-core/tasks/reminders";

function task(id: string, overrides: Partial<WorkspaceTask> = {}): WorkspaceTask {
  return {
    id,
    title: id,
    status: "todo",
    priority: "medium",
    dueDate: "2026-12-30",
    description: "",
    tagIds: [],
    assigneeIds: [],
    source: null,
    detachedAt: null,
    reminder: { enabled: true, time: "09:00" },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const at = new Date(2026, 11, 30, 9, 0).getTime();

test("a reminder is due once its local moment passes", () => {
  const tasks = [task("a")];
  assert.deepEqual(
    dueTaskReminders(tasks, at - 1_000, at).map((reminder) => reminder.id),
    ["a|2026-12-30|09:00"],
  );
  assert.equal(dueTaskReminders(tasks, at, at + 60_000).length, 0);
  assert.equal(dueTaskReminders(tasks, at - 60_000, at - 1).length, 0);
});

test("done, switched off, and undated tasks stay quiet", () => {
  const tasks = [
    task("done", { status: "done" }),
    task("off", { reminder: { enabled: false, time: "09:00" } }),
    task("none", { reminder: undefined }),
    task("undated", { dueDate: null }),
  ];
  assert.equal(dueTaskReminders(tasks, 0, at + 1).length, 0);
});

test("clock times are strict", () => {
  assert.equal(isReminderTime("23:59"), true);
  assert.equal(isReminderTime("24:00"), false);
  assert.equal(isReminderTime("9:00"), false);
});
