import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { isBrowserRuntime } from "./runtime";

export type AppNotification = {
  title: string;
  body: string;
  tag: string;
  url: string;
};

/**
 * @name allowNotifications
 * @description Whether the system lets Skriuw notify, asking once when it has
 * not been decided. Call it from a user gesture, which Safari requires.
 *
 * @example
 * if (await allowNotifications()) await showNotification(message);
 */
export async function allowNotifications(): Promise<boolean> {
  if (isBrowserRuntime()) {
    if (typeof Notification === "undefined") return false;
    if (Notification.permission === "default") await Notification.requestPermission();
    return Notification.permission === "granted";
  }
  if (await isPermissionGranted()) return true;
  return (await requestPermission()) === "granted";
}

async function showInBrowser(message: AppNotification): Promise<void> {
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

/**
 * @name showNotification
 * @description Shows one system notification when permitted. In the browser a
 * click opens `url`; the desktop notification carries no action.
 *
 * @example
 * await showNotification({ title: "Call Sam", body: "Due today", tag: id, url });
 */
export async function showNotification(message: AppNotification): Promise<void> {
  if (!(await allowNotifications())) return;
  if (isBrowserRuntime()) await showInBrowser(message);
  else sendNotification({ title: message.title, body: message.body });
}

const OPEN_MESSAGE = "skriuw:open-hash";
const MAX_FIRED = 300;

export type FiredReminders = {
  has(id: string): boolean;
  add(ids: readonly string[]): void;
};

function readFired(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * @name firedReminders
 * @description Which reminders this device has already shown, remembered
 * across restarts under `key` and bounded to the most recent ones.
 *
 * @example
 * const fired = firedReminders("skriuw.tasks.reminders.fired");
 */
export function firedReminders(key: string): FiredReminders {
  let fired = readFired(key);
  return {
    has: (id) => fired.includes(id),
    add: (ids) => {
      fired = [...fired, ...ids].slice(-MAX_FIRED);
      try {
        localStorage.setItem(key, JSON.stringify(fired));
      } catch {
        return;
      }
    },
  };
}

/**
 * @name onNotificationOpen
 * @description Follows a clicked browser notification to its route when the
 * service worker forwards one under `prefix`. Returns the unsubscribe.
 *
 * @example
 * const stop = onNotificationOpen("#/tasks/");
 */
export function onNotificationOpen(prefix: string): () => void {
  if (!isBrowserRuntime() || !("serviceWorker" in navigator)) return () => undefined;
  const container = navigator.serviceWorker;
  function follow(event: MessageEvent): void {
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const { type, hash } = data as { type?: unknown; hash?: unknown };
    if (type !== OPEN_MESSAGE || typeof hash !== "string") return;
    if (hash.startsWith(prefix)) window.location.hash = hash;
  }
  container.addEventListener("message", follow);
  return () => container.removeEventListener("message", follow);
}
