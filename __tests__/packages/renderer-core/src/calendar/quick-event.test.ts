import { expect, test } from "vitest";
import { parseQuickEvent, quickEventDraft } from "@skriuw/renderer-core/calendar/quick-event";

test.each([
  ["Lunch with Sanne 12:30", { title: "Lunch with Sanne", startMinute: 750, endMinute: 810 }],
  ["Dentist 9:15-10:00 downtown", { title: "Dentist downtown", startMinute: 555, endMinute: 600 }],
  ["Late 23:30", { title: "Late", startMinute: 1410, endMinute: 1440 }],
  ["Room 101 review", { title: "Room 101 review", startMinute: null, endMinute: null }],
  ["Backwards 14:00-13:00", { title: "Backwards", startMinute: 840, endMinute: 900 }],
])("reads %j", (text, expected) => {
  expect(parseQuickEvent(text)).toEqual(expected);
});

test("a draft without a clock lasts all day, and one without a title is refused", () => {
  const allDay = quickEventDraft("Holiday", "2026-12-24", "calendar", "UTC");
  expect(allDay).toMatchObject({ title: "Holiday", allDay: true, startDay: "2026-12-24" });
  const timed = quickEventDraft("Call 9:00", "2026-12-24", "calendar", "UTC");
  expect(timed).toMatchObject({ allDay: false, startTime: "09:00", endTime: "10:00" });
  expect(quickEventDraft(" 9:00 ", "2026-12-24", "calendar", "UTC")).toBeNull();
});
