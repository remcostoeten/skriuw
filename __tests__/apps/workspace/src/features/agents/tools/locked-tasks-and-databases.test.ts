import { describe, expect, test } from "vitest";
import { createHarness } from "../harness";

const SEEDS = [
  { id: "projects", kind: "folder", title: "Projects" },
  { id: "plan", kind: "note", title: "Plan", parentId: "projects" },
  { id: "secret", kind: "note", title: "Secret", parentId: "projects", lockedAt: 5 },
] as const;

function linkedTask(noteId: string) {
  return {
    id: `task-${noteId}`,
    title: `Task in ${noteId}`,
    status: "todo" as const,
    priority: "medium" as const,
    dueDate: null,
    description: "",
    tagIds: [],
    assigneeIds: [],
    source: { noteId, blockId: "block-1" },
    detachedAt: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("agent tools and locked notes", () => {
  test("tasks from a locked note are neither listed nor editable", async () => {
    const harness = createHarness([...SEEDS]);
    harness.store.applyOperations(
      ["plan", "secret"].map((noteId) => ({ type: "create_task", task: linkedTask(noteId) })),
    );
    const listed = await harness.ok("list_tasks");
    expect(JSON.stringify(listed)).not.toContain("Task in secret");
    expect(listed.total).toBe(1);
    const update = await harness.call("update_task", { taskId: "task-secret", title: "x" });
    expect(update.text).toContain("locked");
  });

  test("a database read leaves out locked rows", async () => {
    const harness = createHarness([...SEEDS]);
    const database = await harness.ok("read_database", { folderId: "projects" });
    expect(database.rows.map((row: { noteId: string }) => row.noteId)).toEqual(["plan"]);
  });
});
