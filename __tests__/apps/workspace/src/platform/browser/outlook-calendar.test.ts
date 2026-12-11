import assert from "node:assert/strict";
import { test } from "vitest";
import type { MirrorCalendar } from "@skriuw/renderer-core/contracts/workspace";
import {
  GRAPH_API,
  outlookEventsUrl,
  outlookMissingMasters,
  outlookSyncToken,
} from "@/platform/browser/outlook-calendar";

const DAY = 86_400_000;
const now = 1_796_000_000_000;

function calendar(syncToken: string | null): MirrorCalendar {
  return {
    id: "gc1",
    connectionId: "acct",
    remoteId: "cal/1=",
    name: "Calendar",
    color: "blue",
    access: "owner",
    defaultZone: "UTC",
    syncToken,
  };
}

test("a first pull asks for a window from 60 days back to 400 ahead", () => {
  const { url, incremental } = outlookEventsUrl(calendar(null), now);
  assert.equal(incremental, false);
  assert.ok(url.startsWith(`${GRAPH_API}/me/calendars/cal%2F1%3D/calendarView/delta?`));
  const query = new URL(url).searchParams;
  const from = Date.parse(query.get("startDateTime") ?? "");
  const to = Date.parse(query.get("endDateTime") ?? "");
  assert.equal(Math.round((to - from) / DAY), 460);
});

test("later pulls follow the delta link until the window ages", () => {
  const link = `${GRAPH_API}/me/calendars/x/calendarView/delta?$deltatoken=a|b`;
  const token = outlookSyncToken(calendar(null), true, link, now);
  assert.deepEqual(outlookEventsUrl(calendar(token), now + DAY), { url: link, incremental: true });
  assert.equal(outlookEventsUrl(calendar(token), now + 40 * DAY).incremental, false);
  const kept = outlookSyncToken(calendar(token), false, `${link}2`, now + DAY);
  assert.equal(kept.split("|")[0], token.split("|")[0]);
});

test("dates of a series ask for the masters the page does not hold", () => {
  const items = [
    { id: "d1", type: "occurrence", seriesMasterId: "m1" },
    { id: "d2", type: "occurrence", seriesMasterId: "m2" },
    { id: "d3", type: "occurrence", seriesMasterId: "m2" },
    { id: "m1", type: "seriesMaster", subject: "Kerst" },
    { id: "gone", "@removed": { reason: "deleted" }, seriesMasterId: "m3" },
  ];
  assert.deepEqual(outlookMissingMasters(items), ["m2"]);
});
