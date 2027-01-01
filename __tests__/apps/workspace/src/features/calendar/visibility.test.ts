import assert from "node:assert/strict";
import { test } from "vitest";
import {
  sameHiddenCalendars,
  selectHiddenCalendars,
  setCalendarHidden,
  visibleOccurrences,
} from "@/features/calendar/visibility";
import { DEFAULT_WORKSPACE_SETTINGS, calendarHiddenIds } from "@/features/settings/settings-model";
import { updateSettings } from "@/store/settings";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { setupTauriInvokeStub } from "../../shared/tauri-stub";

setupTauriInvokeStub();

function occurrence(key: string, calendarId: string): EventOccurrence {
  return {
    key,
    eventId: key,
    seriesId: null,
    calendarId,
    title: key,
    location: "",
    start: { kind: "date", date: "2027-01-01" },
    end: { kind: "date", date: "2027-01-02" },
    startUtc: 0,
    endUtc: 0,
    editable: true,
  } as unknown as EventOccurrence;
}

function openStore() {
  return createRendererStore(
    createInitialState({
      protocolVersion: 1,
      activeNoteId: null,
      nodes: [],
      documents: [],
      historyHeaders: [],
      settings: DEFAULT_WORKSPACE_SETTINGS,
    }),
  );
}

test("the stored hidden ids survive bad values", () => {
  for (const stored of [undefined, null, "work", 3, { work: true }]) {
    assert.deepEqual(
      calendarHiddenIds({ ...DEFAULT_WORKSPACE_SETTINGS, calendarHiddenIds: stored }),
      [],
    );
  }
  assert.deepEqual(
    calendarHiddenIds({ ...DEFAULT_WORKSPACE_SETTINGS, calendarHiddenIds: ["work", 3, null] }),
    ["work"],
  );
});

test("the filter leaves out hidden calendars and keeps the array when nothing is hidden", () => {
  const occurrences = [occurrence("a", "home"), occurrence("b", "work"), occurrence("c", "home")];
  assert.deepEqual(
    visibleOccurrences(occurrences, new Set(["work"])).map((item) => item.key),
    ["a", "c"],
  );
  assert.equal(visibleOccurrences(occurrences, new Set()), occurrences);
  assert.equal(visibleOccurrences(occurrences, new Set(["removed"])), occurrences);
});

test("hiding applies at once and the set changes only with the ids", () => {
  const store = openStore();
  const binding = store.createBinding(selectHiddenCalendars, sameHiddenCalendars);
  let notified = 0;
  binding.subscribe(() => {
    notified += 1;
  });

  setCalendarHidden(store, "work", true);
  const hidden = binding.getSnapshot();
  assert.deepEqual([...hidden], ["work"]);
  assert.equal(notified, 1);

  setCalendarHidden(store, "work", true);
  updateSettings(store, {
    ...store.getState().settings,
    calendarHiddenIds: ["work"],
    calendarLastView: "month",
  });
  assert.equal(binding.getSnapshot(), hidden);
  assert.equal(notified, 1);

  setCalendarHidden(store, "work", false);
  assert.equal(binding.getSnapshot().size, 0);
  assert.deepEqual(calendarHiddenIds(store.getState().settings), []);
  assert.equal(notified, 2);
});
