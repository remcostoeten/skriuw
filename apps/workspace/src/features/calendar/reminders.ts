import {
  onAction,
  registerActionTypes,
  sendNotification,
  type ActionPerformed,
} from "@tauri-apps/plugin-notification";
import { formatClock } from "@skriuw/renderer-core/calendar/layout";
import {
  meetingLink,
  type MeetingLink,
  type MeetingProvider,
} from "@skriuw/renderer-core/calendar/meeting-link";
import { dueReminders, type DueReminder } from "@skriuw/renderer-core/calendar/reminders";
import { calendarHash } from "@skriuw/renderer-core/calendar/route";
import { dateKeyOf, shiftDay, todayKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { showsCalendar } from "@/features/settings/settings-model";
import { openExternalUrl } from "@/platform/runtime/external-links";
import {
  allowNotifications,
  firedReminders,
  onNotificationOpen,
  showNotification,
} from "@/platform/runtime/notifications";
import { t } from "@/shared/i18n/translate";
import { showToast } from "@/shared/ui/toast";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  pushRemindersSupported,
  subscribeForPushReminders,
  syncPushReminders,
  type ReminderMessage,
} from "./push-schedule";
import { calendarRanges } from "./ranges";
import { reminderBody } from "./text";

const TICK_MS = 30_000;
const FIRED_KEY = "skriuw.calendar.reminders.fired";
const PUSH_HORIZON_DAYS = 14;
const MAX_TITLE_LENGTH = 200;
const CALENDAR_HASH_PREFIX = "#/calendar/";
const CALL_ACTIONS = "calendar-call";
const JOIN_ACTION = "join";

const SERVICE_NAMES: Record<MeetingProvider, string> = {
  teams: "Teams",
  meet: "Google Meet",
  zoom: "Zoom",
  webex: "Webex",
};

let joinListener: Promise<unknown> | null = null;

function clockOf(utc: number): string {
  const date = new Date(utc);
  return formatClock(date.getHours() * 60 + date.getMinutes());
}

/**
 * @name reminderMessage
 * @description The notification of a reminder. It names the service of a
 * video call and never carries the call's link, because this message is also
 * what the push schedule uploads.
 * @example await showNotification(reminderMessage(reminder));
 */
export function reminderMessage(reminder: DueReminder): ReminderMessage {
  const { occurrence } = reminder;
  const call = meetingLink(occurrence.location, occurrence.description);
  const when =
    occurrence.start.kind === "date"
      ? t("calendar.allDay")
      : reminderBody(reminder, clockOf(occurrence.startUtc));
  const date =
    occurrence.start.kind === "date"
      ? occurrence.start.date
      : dateKeyOf(new Date(occurrence.startUtc));
  return {
    title: (occurrence.title || t("calendar.untitledEvent")).slice(0, MAX_TITLE_LENGTH),
    body: call ? t("calendar.joinReminder", { when, service: SERVICE_NAMES[call.provider] }) : when,
    tag: reminder.id,
    url: calendarHash("day", date, occurrence.key),
  };
}

function joinCall({ actionId, notification }: ActionPerformed): void {
  const call = meetingLink(String(notification?.extra["call"] ?? ""), "");
  if (actionId !== JOIN_ACTION || call === null) return;
  openExternalUrl(call.url).catch(() => showToast({ message: t("calendar.joinFailed") }));
}

async function offerJoin(): Promise<void> {
  joinListener ??= onAction(joinCall);
  try {
    await joinListener;
  } catch (error) {
    joinListener = null;
    throw error;
  }
  await registerActionTypes([
    { id: CALL_ACTIONS, actions: [{ id: JOIN_ACTION, title: t("calendar.joinAction") }] },
  ]);
}

async function showCallReminder(message: ReminderMessage, call: MeetingLink): Promise<void> {
  if (!(await allowNotifications())) return;
  try {
    await offerJoin();
  } catch (error) {
    console.warn("reminder without join action", error);
    await showNotification(message);
    return;
  }
  sendNotification({
    title: message.title,
    body: message.body,
    actionTypeId: CALL_ACTIONS,
    extra: { call: call.url },
  });
}

function showReminder(reminder: DueReminder): Promise<void> {
  const { location, description } = reminder.occurrence;
  const call = isBrowserRuntime() ? null : meetingLink(location, description);
  const message = reminderMessage(reminder);
  return call ? showCallReminder(message, call) : showNotification(message);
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
    return (await allowNotifications()) ? "granted" : "denied";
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
    if (calendarRanges.loaded(from, to)) {
      const now = Date.now();
      const due = dueReminders(
        calendarRanges.occurrences(from, to),
        now,
        now + PUSH_HORIZON_DAYS * 86_400_000,
      );
      await syncPushReminders(due, reminderMessage, true);
    }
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
  const fired = firedReminders(FIRED_KEY);
  const stopOpening = onNotificationOpen(CALENDAR_HASH_PREFIX);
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
      (reminder) => !fired.has(reminder.id),
    );
    last = now;
    if (due.length === 0) return;
    fired.add(due.map((reminder) => reminder.id));
    for (const reminder of due) {
      showReminder(reminder).catch((error: unknown) => console.warn("reminder failed", error));
    }
  }

  tick();
  const timer = setInterval(tick, TICK_MS);
  return () => {
    clearInterval(timer);
    stopOpening();
  };
}
