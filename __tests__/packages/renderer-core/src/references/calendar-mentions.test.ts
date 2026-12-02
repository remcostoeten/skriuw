import { expect, test } from "vitest";
import {
  eventMentionHref,
  eventMentionId,
  isCalendarMentionKind,
  parseEventMentionHref,
  parseEventMentionId,
} from "../../../../../packages/renderer-core/src/references/calendar-mentions";

test.each(["standup", "standup@2026-11-30", "standup@2026-11-30T09:00:00"])(
  "parses and prints the event id %s",
  (id) => {
    const mention = parseEventMentionId(id);
    expect(mention && eventMentionId(mention)).toBe(id);
    expect(mention && parseEventMentionHref(eventMentionHref(mention))).toEqual(mention);
  },
);

test.each([
  "",
  "a/b",
  "a:b",
  "a".repeat(129),
  "a@2026-02-30",
  "a@2026-11-30T25:00:00",
  "a@2026-11-30T09:00",
  "a@",
  "a@2026-11-30@x",
])("rejects the event id %j", (id) => {
  expect(parseEventMentionId(id)).toBeNull();
});

test("encodes the occurrence in the href", () => {
  expect(eventMentionHref({ eventId: "a", on: "2026-11-30T09:00:00" })).toBe(
    "skriuw://event/a?on=2026-11-30T09%3A00%3A00",
  );
});

test.each([
  "https://event/a",
  "skriuw://day/2026-11-30",
  "skriuw://event/",
  "skriuw://event/a?on=",
  "skriuw://event/a?at=2026-11-30",
  "skriuw://event/a?on=2026-11-30&on=2026-12-01",
  "skriuw://event/a?on=2026-11-30?x",
])("rejects the href %s", (href) => {
  expect(parseEventMentionHref(href)).toBeNull();
});

test("only day and event are calendar kinds", () => {
  expect(["day", "event", "note", "person", null].filter(isCalendarMentionKind)).toEqual([
    "day",
    "event",
  ]);
});
