import assert from "node:assert/strict";
import { test } from "vitest";
import {
  calendarHash,
  canonicalCalendarHash,
  parseCalendarHash,
  stepCalendarDate,
} from "@skriuw/renderer-core/calendar/route";

const TODAY = "2026-12-01";

test("calendarHash writes the view, the date and an encoded event", () => {
  assert.equal(calendarHash("week", "2026-11-30"), "#/calendar/week/2026-11-30");
  assert.equal(calendarHash("day", "2026-11-30", "a b/c"), "#/calendar/day/2026-11-30?e=a%20b%2Fc");
});

test("parseCalendarHash reads a full location and falls back per part", () => {
  assert.deepEqual(parseCalendarHash("#/calendar/month/2026-11-30?e=x%20y", TODAY, "week"), {
    view: "month",
    date: "2026-11-30",
    event: "x y",
  });
  assert.deepEqual(parseCalendarHash("#/calendar", TODAY, "agenda"), {
    view: "agenda",
    date: TODAY,
    event: null,
  });
  assert.deepEqual(parseCalendarHash("#/calendar/week/2026-02-30", TODAY, "day"), {
    view: "week",
    date: TODAY,
    event: null,
  });
  assert.deepEqual(parseCalendarHash("#/calendar/banana", TODAY, "month"), {
    view: "month",
    date: TODAY,
    event: null,
  });
  assert.equal(parseCalendarHash("#/journal/2026-11-30", TODAY, "week"), null);
  assert.equal(parseCalendarHash("#/calendarish", TODAY, "week"), null);
});

test("an invalid e parameter is dropped, not thrown", () => {
  assert.equal(
    parseCalendarHash("#/calendar/day/2026-11-30?e=%E0%A4%A", TODAY, "week")?.event,
    null,
  );
  assert.equal(parseCalendarHash("#/calendar/day/2026-11-30?e=", TODAY, "week")?.event, null);
});

test("canonical hashes with the preview on", () => {
  function on(hash: string) {
    return canonicalCalendarHash(hash, true, TODAY, "week");
  }
  assert.equal(on("#/calendar"), `#/calendar/week/${TODAY}`);
  assert.equal(on("#/calendar/day/2026-11-30"), null);
  assert.equal(on("#/calendar/week/2026-02-30"), `#/calendar/week/${TODAY}`);
  assert.equal(on("#/calendar/banana"), `#/calendar/week/${TODAY}`);
  assert.equal(on("#/journal"), `#/calendar/day/${TODAY}`);
  assert.equal(on("#/journal/2026-11-30"), "#/calendar/day/2026-11-30");
  assert.equal(on("#/journal/not-a-day"), `#/calendar/day/${TODAY}`);
  assert.equal(on("#/notes"), null);
  assert.equal(on("#/calendar/day/2026-11-30?e=abc"), null);
});

test("Stream and Month keep dated journal links with the preview on", () => {
  function overview(hash: string) {
    return canonicalCalendarHash(hash, true, TODAY, "week", true);
  }
  assert.equal(overview("#/journal/2026-11-30"), null);
  assert.equal(overview("#/journal"), `#/calendar/day/${TODAY}`);
  assert.equal(overview("#/journal/not-a-day"), `#/calendar/day/${TODAY}`);
  assert.equal(overview("#/calendar/day/2026-11-30"), null);
});

test("canonical hashes with the preview off", () => {
  function off(hash: string) {
    return canonicalCalendarHash(hash, false, TODAY, "week");
  }
  assert.equal(off("#/calendar"), "#/journal");
  assert.equal(off("#/calendar/day/2026-11-30"), "#/journal/2026-11-30");
  assert.equal(off("#/calendar/week/2026-02-30"), "#/journal");
  assert.equal(off("#/calendar/banana"), "#/journal");
  assert.equal(off("#/journal"), null);
  assert.equal(off("#/journal/2026-11-30"), null);
});

test("stepping a month from 31 January lands on 28 February", () => {
  assert.equal(stepCalendarDate("month", "2026-01-31", 1), "2026-02-28");
  assert.equal(stepCalendarDate("day", "2026-12-31", 1), "2027-01-01");
  assert.equal(stepCalendarDate("week", "2026-11-30", -1), "2026-11-23");
  assert.equal(stepCalendarDate("agenda", "2026-11-30", 1), "2026-12-07");
});
