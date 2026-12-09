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
import { calendarHash } from "@skriuw/renderer-core/calendar/route";
import { dateKeyOf, shiftDay, todayKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { showsCalendar } from "@/features/settings/settings-model";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  pushRemindersSupported,
  subscribeForPushReminders,
  syncPushReminders,
  type ReminderMessage,
} from "./push-schedule";
import { calendarRanges } from "./ranges";

const TICK_MS = 30_000;
const FIRED_KEY = "skriuw.calendar.reminders.fired";
const MAX_FIRED = 300;
const PUSH_HORIZON_DAYS = 14;
const MAX_TITLE_LENGTH = 200;
const OPEN_MESSAGE = "skriuw:open-hash";
const CALENDAR_HASH_PREFIX = "#/calendar/";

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

function reminderMessage(reminder: DueReminder): ReminderMessage {
  const { occurrence } = reminder;
  const date =
    occurrence.start.kind === "date"
      ? occurrence.start.date
      : dateKeyOf(new Date(occurrence.startUtc));
  return {
    title: (occurrence.title || "Untitled event").slice(0, MAX_TITLE_LENGTH),
    body:
      occurrence.start.kind === "date"
        ? "All day"
        : reminderText(reminder, clockOf(occurrence.startUtc)),
    tag: reminder.id,
    url: calendarHash("day", date, occurrence.key),
  };
}

async function showInBrowser(message: ReminderMessage): Promise<void> {
  const registration =
    "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  const options = {
    body: message.body,
    tag: message.tag,
    icon: new URL("icon-192.png", document.baseURI).href,
    data: { url: message.url },
  };
  if (registration) {
    await registration.showNotification(message.title, options);
    return;
  }
  const notification = new Notification(message.title, options);
  notification.addEventListener("click", () => {
    window.focus();
    window.location.hash = message.url;
    notification.close();
  });
}

async function notify(reminder: DueReminder): Promise<void> {
  if (!(await allowed())) return;
  const message = reminderMessage(reminder);
  if (isBrowserRuntime()) await showInBrowser(message);
  else sendNotification({ title: message.title, body: message.body });
}

function openFromNotification(event: MessageEvent): void {
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null) return;
  const { type, hash } = data as { type?: unknown; hash?: unknown };
  if (type !== OPEN_MESSAGE || typeof hash !== "string") return;
  if (hash.startsWith(CALENDAR_HASH_PREFIX)) window.location.hash = hash;
}

function pushHorizon(): { from: string; to: string } {
  const today = todayKey();
  return { from: today, to: shiftDay(today, PUSH_HORIZON_DAYS + 1) };
}

/**
 * @name enableReminderNotifications
 * @description Asks for notification permission from a user gesture, which
 * Safari requires, and hands the coming reminders to the cloud so they also
 * arrive while Skriuw is closed.
 * @example await enableReminderNotifications();
 */
export async function enableReminderNotifications(): Promise<NotificationPermission> {
  if (!isBrowserRuntime()) {
    return (await allowed()) ? "granted" : "denied";
  }
  if (typeof Notification === "undefined") return "denied";
  const permission =
    Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
  if (permission === "granted" && pushRemindersSupported()) {
    await subscribeForPushReminders();
    const { from, to } = pushHorizon();
    calendarRanges.ensure(from, to);
    const now = Date.now();
    const due = calendarRanges.loaded(from, to)
      ? dueReminders(
          calendarRanges.occurrences(from, to),
          now,
          now + PUSH_HORIZON_DAYS * 86_400_000,
        )
      : [];
    await syncPushReminders(due, reminderMessage, true);
  }
  return permission;
}

/**
 * @name startCalendarReminders
 * @description Notifies the reminders of the coming days while the app runs
 * and the calendar preview is on. A reminder fires once, also across
 * restarts, and never for a moment that passed before the app started. In
 * the browser it also keeps the cloud push schedule current, so reminders
 * arrive while the app is closed.
 * @example const stop = startCalendarReminders(store);
 */
export function startCalendarReminders(store: RendererStore): () => void {
  let last = Date.now();
  let fired = readFired();
  const pushes = isBrowserRuntime() && pushRemindersSupported();

  function schedulePush(now: number): void {
    if (!pushes) return;
    if (!showsCalendar(store.getState().settings)) {
      syncPushReminders([], reminderMessage).catch((error: unknown) =>
        console.warn("push reminder schedule failed", error),
      );
      return;
    }
    const { from, to } = pushHorizon();
    calendarRanges.ensure(from, to);
    if (!calendarRanges.loaded(from, to)) return;
    const due = dueReminders(
      calendarRanges.occurrences(from, to),
      now,
      now + PUSH_HORIZON_DAYS * 86_400_000,
    );
    syncPushReminders(due, reminderMessage).catch((error: unknown) =>
      console.warn("push reminder schedule failed", error),
    );
  }

  function tick(): void {
    const now = Date.now();
    schedulePush(now);
    if (!showsCalendar(store.getState().settings)) {
      last = now;
      return;
    }
    const today = todayKey();
    const from = shiftDay(today, -1);
    const to = shiftDay(today, 3);
    calendarRanges.ensure(from, to);
    if (!calendarRanges.loaded(from, to)) return;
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
  if (pushes) navigator.serviceWorker.addEventListener("message", openFromNotification);
  return () => {
    clearInterval(timer);
    if (pushes) navigator.serviceWorker.removeEventListener("message", openFromNotification);
  };
}
