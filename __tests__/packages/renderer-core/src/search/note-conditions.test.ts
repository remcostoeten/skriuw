import assert from "node:assert/strict";
import { test } from "vitest";
import { dateCondition, propertyCondition } from "@skriuw/renderer-core/search/note-conditions";
import type { RendererState } from "@skriuw/renderer-core/store/types";

const at = new Date(2026, 9, 7, 12).getTime();
const state = {
  sourceNodes: new Map([["note-1", { createdAt: at }]]),
  metadata: new Map([["note-1", { updatedAt: at }]]),
  people: new Map(),
  propertiesByNoteId: new Map([
    [
      "note-1",
      [
        {
          name: "Status",
          value: { type: "select", value: "o1" },
          options: [{ id: "o1", label: "In progress" }],
        },
      ],
    ],
  ]),
} as unknown as RendererState;

test("a date matches its year, month and day and compares across them", () => {
  function match(query: string): boolean | undefined {
    return dateCondition(state, "created", query, "2026-10-08")?.("note-1");
  }
  for (const query of ["2026", "2026-10", "2026-10-07", "yesterday", ">2026-09", "<=2026-10-07"]) {
    assert.equal(match(query), true, query);
  }
  assert.equal(match("today"), false);
  assert.equal(match(">2026-10"), false);
  assert.equal(match("2026-13-40"), undefined);
});

test("a property matches by option label and an unknown property is reported", () => {
  assert.equal(propertyCondition(state, "status", "in PROGRESS")?.("note-1"), true);
  assert.equal(propertyCondition(state, "status", "done")?.("note-1"), false);
  assert.equal(propertyCondition(state, "owner", "x"), null);
});
