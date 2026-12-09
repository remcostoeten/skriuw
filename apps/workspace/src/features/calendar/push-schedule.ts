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
const UPLOADED_KEY = "skriuw.calendar.push.uploaded";

let publicKeyRequest: Promise<string | null> | null = null;
let lastUpload: { fingerprint: string; at: number } | null = null;
let running: Promise<void> | null = null;

function readUploadedEndpoint(): string | null {
  try {
    return localStorage.getItem(UPLOADED_KEY);
  } catch {
    return null;
  }
}

function writeUploadedEndpoint(endpoint: string | null): void {
  try {
    if (endpoint) localStorage.setItem(UPLOADED_KEY, endpoint);
    else localStorage.removeItem(UPLOADED_KEY);
  } catch {
    return;
  }
}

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
 * network and keeps the user gesture Safari requires.
 * @example useEffect(() => void preparePushReminders(), []);
 */
export async function preparePushReminders(): Promise<void> {
  if (!authConfiguration.available || !pushRemindersSupported()) return;
  await pushPublicKey(authConfiguration.baseUrl);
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
    const endpoint = subscription?.endpoint ?? readUploadedEndpoint();
    if (!endpoint || readUploadedEndpoint() === null) return;
    await upload(baseUrl, token, "DELETE", { endpoint });
    writeUploadedEndpoint(null);
    lastUpload = null;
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
  writeUploadedEndpoint(subscription.endpoint);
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
  if (running) return running;
  running = sync(reminders, message, force).finally(() => {
    running = null;
  });
  return running;
}
