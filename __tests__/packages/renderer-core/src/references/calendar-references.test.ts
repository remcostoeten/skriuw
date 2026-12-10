import { expect, test } from "vitest";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import {
  eventMentionSources,
  noteCalendarReferences,
  occurrenceMention,
  replaceCalendarReferences,
} from "@skriuw/renderer-core/references/calendar-references";

function doc(...mentions: { kind: string; id: string }[]) {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: mentions.map((attrs) => ({ type: "mention_ref", attrs: { ...attrs, label: "" } })),
      },
    ],
  };
}

test("indexes day and event mentions like storage does, once each", () => {
  const references = noteCalendarReferences(
    "note",
    doc(
      { kind: "event", id: "standup@2026-12-10T09:00:00" },
      { kind: "event", id: "dentist" },
      { kind: "event", id: "dentist" },
      { kind: "day", id: "2026-12-10" },
      { kind: "person", id: "ada" },
    ),
  );
  expect(references).toEqual([
    { sourceNoteId: "note", kind: "day", targetId: "2026-12-10", occurrence: "" },
    { sourceNoteId: "note", kind: "event", targetId: "dentist", occurrence: "" },
    {
      sourceNoteId: "note",
      kind: "event",
      targetId: "standup",
      occurrence: "2026-12-10T09:00:00",
    },
  ]);
});

test("replacing one note's mentions keeps the others and reports no change as null", () => {
  const start = [
    ...noteCalendarReferences("a", doc({ kind: "event", id: "dentist" })),
    ...noteCalendarReferences("b", doc({ kind: "event", id: "dentist" })),
  ];
  expect(replaceCalendarReferences(start, "a", doc({ kind: "event", id: "dentist" }))).toBeNull();
  const next = replaceCalendarReferences(start, "a", doc());
  expect(next?.map((reference) => reference.sourceNoteId)).toEqual(["b"]);
});

test("an occurrence of a series is mentioned by its date, a single event by its id", () => {
  const base = { eventId: "standup", seriesId: null, originalStart: null } as const;
  expect(occurrenceMention(base as unknown as EventOccurrence)).toEqual({
    eventId: "standup",
    on: null,
  });
  const dated = {
    eventId: "override",
    seriesId: "standup",
    originalStart: "2026-12-10T09:00:00",
  } as unknown as EventOccurrence;
  expect(occurrenceMention(dated)).toEqual({ eventId: "standup", on: "2026-12-10T09:00:00" });
});

test("a date of a series lists notes about that date and about the whole series", () => {
  const references = [
    ...noteCalendarReferences("whole", doc({ kind: "event", id: "standup" })),
    ...noteCalendarReferences("same", doc({ kind: "event", id: "standup@2026-12-10" })),
    ...noteCalendarReferences("other", doc({ kind: "event", id: "standup@2026-12-11" })),
  ];
  expect(eventMentionSources(references, { eventId: "standup", on: "2026-12-10" })).toEqual([
    "whole",
    "same",
  ]);
  expect(eventMentionSources(references, { eventId: "standup", on: null })).toEqual([
    "whole",
    "same",
    "other",
  ]);
});
