import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  canonicalizeCalendarRoute,
  openCalendarDate,
  openCalendarToday,
  openCalendarView,
  openJournalView,
  stepCalendar,
} from "@/features/calendar/navigation";
import { journalViewMode, setJournalViewMode } from "@/features/journal/view-mode";
import { todayKey } from "@skriuw/renderer-core/journal/dates";

type FakeWindow = { pushes: number; replaces: number; location: { hash: string } };

const previousWindow = globalThis.window;
const previousEvent = globalThis.HashChangeEvent;

afterEach(() => {
  globalThis.window = previousWindow;
  globalThis.HashChangeEvent = previousEvent;
});

function fakeWindow(hash: string): FakeWindow {
  const state = { pushes: 0, replaces: 0, current: hash };
  const location = {
    get hash() {
      return state.current;
    },
    set hash(next: string) {
      state.pushes += 1;
      state.current = next;
    },
  };
  globalThis.HashChangeEvent = class extends Event {} as unknown as typeof HashChangeEvent;
  globalThis.window = {
    location,
    localStorage: { getItem: () => null, setItem: () => undefined },
    history: {
      replaceState: (_data: unknown, _title: string, next: string) => {
        state.replaces += 1;
        state.current = next;
      },
    },
    dispatchEvent: () => true,
  } as unknown as Window & typeof globalThis;
  return {
    get pushes() {
      return state.pushes;
    },
    get replaces() {
      return state.replaces;
    },
    location,
  };
}

function storeWith(lastView: string): RendererStore {
  return {
    getState: () => ({ settings: { calendarLastView: lastView } }),
  } as unknown as RendererStore;
}

test("Back after ten steps leaves the calendar", () => {
  const fake = fakeWindow("#/calendar/day/2026-11-30");
  const store = storeWith("day");
  for (let step = 0; step < 10; step += 1) stepCalendar(store, "view", 1);
  assert.equal(fake.location.hash, "#/calendar/day/2026-12-10");
  assert.equal(fake.pushes, 0);
  assert.equal(fake.replaces, 10);
});

test("a view change pushes one entry and keeps the date", () => {
  const fake = fakeWindow("#/calendar/day/2026-11-30");
  openCalendarView(storeWith("month"), "month");
  assert.equal(fake.location.hash, "#/calendar/month/2026-11-30");
  assert.equal(fake.pushes, 1);
  openCalendarView(storeWith("month"), "month");
  assert.equal(fake.pushes, 1);
});

test("steps follow the view and the fixed units", () => {
  const fake = fakeWindow("#/calendar/month/2026-01-31");
  const store = storeWith("month");
  stepCalendar(store, "view", 1);
  assert.equal(fake.location.hash, "#/calendar/month/2026-02-28");
  stepCalendar(store, "week", 1);
  assert.equal(fake.location.hash, "#/calendar/month/2026-03-07");
  stepCalendar(store, "year", -1);
  assert.equal(fake.location.hash, "#/calendar/month/2025-03-07");
  openCalendarDate(store, "2026-12-24");
  assert.equal(fake.location.hash, "#/calendar/month/2026-12-24");
  openCalendarToday(store);
  assert.equal(fake.location.hash, `#/calendar/month/${todayKey()}`);
  assert.equal(fake.pushes, 0);
});

test("a journal view opened from the calendar stays until the page or the calendar returns", () => {
  const fake = fakeWindow("#/calendar/week/2026-11-30");
  const store = storeWith("week");
  openJournalView(store, "stream");
  canonicalizeCalendarRoute(store, true);
  assert.equal(fake.location.hash, "#/journal/2026-11-30");

  setJournalViewMode("page");
  canonicalizeCalendarRoute(store, true);
  assert.equal(fake.location.hash, "#/calendar/day/2026-11-30");

  setJournalViewMode("month");
  canonicalizeCalendarRoute(store, true);
  assert.equal(journalViewMode(), "page");
});
