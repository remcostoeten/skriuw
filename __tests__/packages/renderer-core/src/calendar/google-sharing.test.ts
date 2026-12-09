import assert from "node:assert/strict";
import { test } from "vitest";
import { sharingOf, withGuest } from "@skriuw/renderer-core/calendar/google-sharing";

test("reads the organizer, guests and visibility of a Google event", () => {
  const sharing = sharingOf({
    organizer: { email: "me@example.com", self: true },
    visibility: "private",
    attendees: [
      { email: "me@example.com", organizer: true, self: true, responseStatus: "accepted" },
      { email: "sam@example.com", displayName: "Sam", responseStatus: "tentative" },
      { displayName: "No address" },
    ],
  });
  assert.deepEqual(sharing, {
    organizer: "me@example.com",
    organizedByMe: true,
    visibility: "private",
    attendees: [
      { email: "me@example.com", responseStatus: "accepted", organizer: true, self: true },
      { email: "sam@example.com", displayName: "Sam", responseStatus: "tentative" },
    ],
  });
});

test("an event without sharing data is the calendar default with no guests", () => {
  assert.deepEqual(sharingOf(null), {
    organizer: null,
    organizedByMe: false,
    visibility: "default",
    attendees: [],
  });
  assert.equal(sharingOf({ visibility: "odd" }).visibility, "default");
});

test("adds a guest once and only with an address", () => {
  const one = withGuest([], " Sam@Example.com ");
  assert.deepEqual(one, [{ email: "sam@example.com" }]);
  assert.equal(withGuest(one, "sam@example.com").length, 1);
  assert.equal(withGuest(one, "not an address").length, 1);
});
