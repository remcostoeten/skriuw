import assert from "node:assert/strict";
import { test } from "vitest";
import { parseEventPlan } from "@/features/ai/actions/event";

const TODAY = "2026-12-26";

type Reply = {
  title: string;
  date?: string | null;
  start?: string | null;
  end?: string | null;
  calendar?: string | null;
};

function draftOf(reply: Reply) {
  const parsed = parseEventPlan(JSON.stringify(reply), TODAY);
  assert.ok(parsed.ok);
  return parsed.draft;
}

test("date words resolve against the device's today", () => {
  assert.deepEqual(
    draftOf({ title: "Lunch", date: "tuesday", start: "12:30", end: null, calendar: null }),
    { title: "Lunch", day: "2026-12-29", startMinute: 750, endMinute: null, calendarName: null },
  );
});

test("text without a usable date leaves the date to the writer", () => {
  assert.equal(draftOf({ title: "Lunch", date: null }).day, null);
  assert.equal(draftOf({ title: "Lunch", date: "someday soon" }).day, null);
});

test("an end without a start, or before it, is dropped", () => {
  assert.equal(draftOf({ title: "A", start: null, end: "10:00" }).endMinute, null);
  assert.equal(draftOf({ title: "A", start: "11:00", end: "10:00" }).endMinute, null);
});

test("a reply without a title is refused", () => {
  assert.equal(parseEventPlan("{}", TODAY).ok, false);
  assert.equal(parseEventPlan("Lunch on Tuesday", TODAY).ok, false);
});
