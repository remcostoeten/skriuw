import type { DueReminder } from "@skriuw/renderer-core/calendar/reminders";
import { authConfiguration } from "@/features/auth/config";
import { currentSessionToken } from "@/features/auth/session";
import { encryptPushPayload, fromBase64Url, toBase64Url } from "@/platform/browser/web-push";

export type ReminderMessage = {
  title: string;
  body: string;
  tag: string;
  url: string;
};

type ScheduleUpload = {
  endpoint: string;
  reminders?: { at: number; until: number; payload: string }[];
};

const MAX_REMINDERS = 200;
const REFRESH_MS = 6 * 60 * 60 * 1_000;
const EXPIRES_AFTER_START_MS = 5 * 60 * 1_000;

let publicKeyRequest: Promise<string | null> | null = null;
let lastUpload: { fingerprint: string; at: number } | null = null;
let running: Promise<void> | null = null;
let queued: { reminders: readonly DueReminder[]; force: boolean } | null = null;

async function requestPublicKey(baseUrl: string): Promise<string | null> {
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) throw new Error(`cloud health returned ${response.status}`);
  const body: { pushPublicKey?: unknown } = await response.json();
  return typeof body.pushPublicKey === "string" ? body.pushPublicKey : null;
}

function pushPublicKey(baseUrl: string): Promise<string | null> {
  if (!publicKeyRequest) {
    publicKeyRequest = requestPublicKey(baseUrl);
    publicKeyRequest.catch(() => {
      publicKeyRequest = null;
    });
  }
  return publicKeyRequest;
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options.applicationServerKey;
  return current !== null && toBase64Url(new Uint8Array(current)) === publicKey;
}

async function pushSubscription(
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<PushSubscription> {
  const existing = await registration.pushManager.getSubscription();
  if (existing && sameKey(existing, publicKey)) return existing;
  if (existing) await existing.unsubscribe();
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64Url(publicKey),
  });
}

async function upload(
  baseUrl: string,
  token: string,
  method: "PUT" | "DELETE",
  body: ScheduleUpload,
): Promise<void> {
  const response = await fetch(`${baseUrl}/v1/push/reminders`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`push schedule upload returned ${response.status}`);
}

/**
 * @name pushRemindersSupported
 * @description Whether this browser can receive reminders while Skriuw is
 * closed: a service worker with the Push API and the Notification API.
 * @example if (pushRemindersSupported()) await enablePushReminders();
 */
export function pushRemindersSupported(): boolean {
  return (
    typeof Notification !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof PushManager !== "undefined"
  );
}

/**
 * @name preparePushReminders
 * @description Fetches the cloud's push key ahead of a click, so the
 * subscription that follows the permission prompt does not wait on the
 * network and keeps the user gesture Safari requires. Resolves true when
 * the cloud offers push.
 * @example const offered = await preparePushReminders();
 */
export async function preparePushReminders(): Promise<boolean> {
  if (!authConfiguration.available || !pushRemindersSupported()) return false;
  return (await pushPublicKey(authConfiguration.baseUrl)) !== null;
}

/**
 * @name hasPushSubscription
 * @description Whether this browser already holds a push subscription for
 * reminders, so Settings can offer to set it up again when it does not.
 * @example const subscribed = await hasPushSubscription();
 */
export async function hasPushSubscription(): Promise<boolean> {
  if (!pushRemindersSupported()) return false;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) != null;
}

/**
 * @name subscribeForPushReminders
 * @description Creates this browser's push subscription for the cloud's key.
 * Call it from the click that granted notification permission.
 * @example await subscribeForPushReminders();
 */
export async function subscribeForPushReminders(): Promise<void> {
  if (!authConfiguration.available || !pushRemindersSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  const publicKey = await pushPublicKey(authConfiguration.baseUrl);
  if (publicKey) await pushSubscription(registration, publicKey);
}

async function sync(
  reminders: readonly DueReminder[],
  message: (reminder: DueReminder) => ReminderMessage,
  force: boolean,
): Promise<void> {
  if (!authConfiguration.available || !pushRemindersSupported()) return;
  const baseUrl = authConfiguration.baseUrl;
  const token = await currentSessionToken();
  if (!token) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;

  if (Notification.permission !== "granted" || reminders.length === 0) {
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    const withdrawn = JSON.stringify([token, subscription.endpoint, null]);
    if (lastUpload?.fingerprint === withdrawn) return;
    await upload(baseUrl, token, "DELETE", { endpoint: subscription.endpoint });
    lastUpload = { fingerprint: withdrawn, at: Date.now() };
    return;
  }

  const publicKey = await pushPublicKey(baseUrl);
  if (!publicKey) return;
  const subscription = await pushSubscription(registration, publicKey);
  const keys = subscription.toJSON().keys;
  if (!keys?.["p256dh"] || !keys["auth"]) return;

  const scheduled = reminders.slice(0, MAX_REMINDERS).map((reminder) => ({
    reminder,
    message: message(reminder),
  }));
  const fingerprint = JSON.stringify([
    token,
    subscription.endpoint,
    scheduled.map(({ reminder, message: shown }) => [reminder.at, shown]),
  ]);
  const now = Date.now();
  if (!force && lastUpload?.fingerprint === fingerprint && now - lastUpload.at < REFRESH_MS) {
    return;
  }

  const subscriptionKeys = { p256dh: keys["p256dh"], auth: keys["auth"] };
  const payloads = await Promise.all(
    scheduled.map(async ({ reminder, message: shown }) => ({
      at: Math.floor(reminder.at / 1_000),
      until: Math.floor((reminder.occurrence.startUtc + EXPIRES_AFTER_START_MS) / 1_000),
      payload: await encryptPushPayload(JSON.stringify(shown), subscriptionKeys),
    })),
  );
  await upload(baseUrl, token, "PUT", { endpoint: subscription.endpoint, reminders: payloads });
  lastUpload = { fingerprint, at: now };
}

/**
 * @name syncPushReminders
 * @description Hands the coming reminders of this browser to the cloud, each
 * encrypted for this browser's push subscription, so they arrive while
 * Skriuw is closed. Uploads only when the schedule changed or went stale, and
 * withdraws it when notifications are off or nothing is left to remind.
 * @example await syncPushReminders(due, reminderMessage);
 */
export function syncPushReminders(
  reminders: readonly DueReminder[],
  message: (reminder: DueReminder) => ReminderMessage,
  force = false,
): Promise<void> {
  if (running) {
    queued = { reminders, force: force || (queued?.force ?? false) };
    return running;
  }
  running = sync(reminders, message, force).finally(() => {
    running = null;
    const next = queued;
    queued = null;
    if (next) {
      syncPushReminders(next.reminders, message, next.force).catch((error: unknown) =>
        console.warn("push reminder schedule failed", error),
      );
    }
  });
  return running;
}
