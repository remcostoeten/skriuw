import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceTask } from "@skriuw/renderer-core/contracts/workspace";
import { buildReviewMarkdown } from "@skriuw/renderer-core/journal/review";

function task(title: string, status: WorkspaceTask["status"], dueDate: string | null) {
  const updatedAt = new Date(2026, 9, 7, 12).getTime();
  return { title, status, dueDate, updatedAt } as WorkspaceTask;
}

function entry(dateKey: string, title: string) {
  return { noteId: title, dateKey, title, mood: "good" as const, wordCount: 10, tagIds: [] };
}

test("a week review covers Monday to Sunday and nothing outside it", () => {
  const markdown = buildReviewMarkdown({
    period: "week",
    today: "2026-10-08",
    entries: [entry("2026-10-05", "Monday"), entry("2026-10-12", "Next week")],
    tasks: [task("Shipped", "done", null), task("Late", "todo", "2026-10-01")],
  });
  assert.match(markdown, /^# Week of 2026-10-05 review/);
  assert.match(markdown, /1 entry, 10 words\./);
  assert.ok(!markdown.includes("Next week:"));
  assert.match(markdown, /## Completed\n\n- Shipped/);
  assert.match(markdown, /- Late \(due 2026-10-01\)/);
});

test("an empty month says so in every section", () => {
  const markdown = buildReviewMarkdown({
    period: "month",
    today: "2026-02-10",
    entries: [],
    tasks: [],
  });
  assert.match(markdown, /# Month 2026-02 review/);
  assert.match(markdown, /Nothing written\./);
  assert.match(markdown, /No moods logged\./);
});
