import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { formatClock } from "@skriuw/renderer-core/calendar/layout";
import {
  dueReminders,
  reminderText,
  type DueReminder,
} from "@skriuw/renderer-core/calendar/reminders";
import { shiftDay, todayKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { showsCalendar } from "@/features/settings/settings-model";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { calendarRanges } from "./ranges";

const TICK_MS = 30_000;
const FIRED_KEY = "skriuw.calendar.reminders.fired";
const MAX_FIRED = 300;

function readFired(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(FIRED_KEY) ?? "[]");
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeFired(fired: readonly string[]): void {
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(fired.slice(-MAX_FIRED)));
  } catch {
    return;
  }
}

async function allowed(): Promise<boolean> {
  if (isBrowserRuntime()) {
    if (typeof Notification === "undefined") return false;
    if (Notification.permission === "default") await Notification.requestPermission();
    return Notification.permission === "granted";
  }
  if (await isPermissionGranted()) return true;
  return (await requestPermission()) === "granted";
}

function clockOf(utc: number): string {
  const date = new Date(utc);
  return formatClock(date.getHours() * 60 + date.getMinutes());
}

async function notify(reminder: DueReminder): Promise<void> {
  if (!(await allowed())) return;
  const title = reminder.occurrence.title || "Untitled event";
  const body =
    reminder.occurrence.start.kind === "date"
      ? "All day"
      : reminderText(reminder, clockOf(reminder.occurrence.startUtc));
  if (isBrowserRuntime()) new Notification(title, { body, tag: reminder.id });
  else sendNotification({ title, body });
}

/**
 * @name startCalendarReminders
 * @description Notifies the reminders of the coming days while the app runs
 * and the calendar preview is on. A reminder fires once, also across
 * restarts, and never for a moment that passed before the app started.
 * @example const stop = startCalendarReminders(store);
 */
export function startCalendarReminders(store: RendererStore): () => void {
  let last = Date.now();
  let fired = readFired();

  function tick(): void {
    if (!showsCalendar(store.getState().settings)) {
      last = Date.now();
      return;
    }
    const today = todayKey();
    const from = shiftDay(today, -1);
    const to = shiftDay(today, 3);
    calendarRanges.ensure(from, to);
    if (!calendarRanges.loaded(from, to)) return;
    const now = Date.now();
    const due = dueReminders(calendarRanges.occurrences(from, to), last, now).filter(
      (reminder) => !fired.includes(reminder.id),
    );
    last = now;
    if (due.length === 0) return;
    fired = [...fired, ...due.map((reminder) => reminder.id)];
    writeFired(fired);
    for (const reminder of due) {
      notify(reminder).catch((error: unknown) => console.warn("reminder failed", error));
    }
  }

  tick();
  const timer = setInterval(tick, TICK_MS);
  return () => clearInterval(timer);
}
