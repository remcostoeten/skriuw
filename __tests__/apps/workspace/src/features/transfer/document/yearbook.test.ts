import assert from "node:assert/strict";
import { test } from "vitest";
import {
  JOURNAL_DATE_PROPERTY_ID,
  JOURNAL_MOOD_PROPERTY_ID,
  JOURNAL_ROOT_ID,
} from "@skriuw/renderer-core/journal/constants";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { planYearbook, yearbookBlocks } from "@/features/transfer/document/yearbook";

const DAYS = [
  { id: "march", date: "2026-03-02", words: 3, mood: "good", sealed: null },
  { id: "january", date: "2026-01-05", words: 0, mood: "low", sealed: null },
  { id: "empty", date: "2026-02-01", words: 0, mood: null, sealed: null },
  { id: "secret", date: "2026-04-01", words: 9, mood: "great", sealed: {} },
  { id: "other", date: "2025-12-31", words: 4, mood: null, sealed: null },
] as const;

const state = {
  childrenByParent: new Map([[JOURNAL_ROOT_ID, DAYS.map((day) => day.id)]]),
  nodes: new Map(DAYS.map((day) => [day.id, { id: day.id, kind: "note" }])),
  sourceNodes: new Map(DAYS.map((day) => [day.id, { id: day.id, createdAt: 1 }])),
  metadata: new Map(DAYS.map((day) => [day.id, { wordCount: day.words }])),
  documents: new Map(
    DAYS.map((day) => [
      day.id,
      { markdown: "", documentJson: { type: "doc", content: [] }, sealed: day.sealed },
    ]),
  ),
  propertiesByNoteId: new Map(
    DAYS.map((day) => [
      day.id,
      [
        { id: JOURNAL_DATE_PROPERTY_ID, value: { type: "date", value: day.date } },
        ...(day.mood
          ? [{ id: JOURNAL_MOOD_PROPERTY_ID, value: { type: "select", value: day.mood } }]
          : []),
      ],
    ]),
  ),
} as unknown as RendererState;

const resources = {
  image: async () => null,
  math: async () => null,
  diagram: async () => null,
  drawing: async () => null,
};

test("a year book takes that year's days in order and never reads locked ones", () => {
  const plan = planYearbook(state, 2026);
  assert.deepEqual(
    plan.days.map((day) => day.dateKey),
    ["2026-01-05", "2026-03-02"],
  );
  assert.equal(plan.locked, 1);
});

test("months start on a new page", async () => {
  const blocks = await yearbookBlocks(state, 2026, planYearbook(state, 2026).days, resources);
  assert.equal(blocks.filter((block) => block.kind === "pageBreak").length, 2);
});
