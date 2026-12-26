import assert from "node:assert/strict";
import { test } from "vitest";
import {
  requestCalendarPanel,
  subscribeCalendarPanel,
  type PanelTarget,
} from "@/features/calendar/panel-controller";

test("a request made before the calendar mounts reaches it exactly once", () => {
  const seen: PanelTarget[] = [];
  requestCalendarPanel({ kind: "new", day: "2026-12-29", title: "Lunch" });
  subscribeCalendarPanel((target) => seen.push(target))();
  subscribeCalendarPanel((target) => seen.push(target))();

  assert.equal(seen.length, 1);
});
