import { taskFocusHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { dueTaskReminders, type DueTaskReminder } from "@skriuw/renderer-core/tasks/reminders";
import { availableNote } from "@/features/references/shell";
import {
  firedReminders,
  onNotificationOpen,
  showNotification,
} from "@/platform/runtime/notifications";
import { t } from "@/shared/i18n/translate";

const TICK_MS = 30_000;
const FIRED_KEY = "skriuw.tasks.reminders.fired";
const TASK_HASH_PREFIX = "#/tasks/";

function notify({ id, task }: DueTaskReminder): void {
  showNotification({
    title: task.title.slice(0, 200) || t("tasks.untitledTask"),
    body: t("tasks.dueTodayNotification"),
    tag: id,
    url: taskFocusHash(task.id),
  }).catch((error) => console.warn("task reminder failed", error));
}

/**
 * @name startTaskReminders
 * @description Notifies tasks with a switched-on reminder while the app runs,
 * from the in-memory workspace alone, so it works offline. A reminder fires
 * once, also across restarts, and never for a moment that passed before the
 * app started. Tasks of trashed notes stay quiet.
 *
 * @example
 * useEffect(() => startTaskReminders(store), [store]);
 */
export function startTaskReminders(store: RendererStore): () => void {
  let last = Date.now();
  const fired = firedReminders(FIRED_KEY);
  const stopOpening = onNotificationOpen(TASK_HASH_PREFIX);

  function tick(): void {
    const now = Date.now();
    const state = store.getState();
    const due = dueTaskReminders(state.tasks.values(), last, now).filter(
      ({ id, task }) =>
        !fired.has(id) && (task.source === null || availableNote(state, task.source.noteId)),
    );
    last = now;
    if (due.length === 0) return;
    fired.add(due.map((reminder) => reminder.id));
    for (const reminder of due) notify(reminder);
  }

  const timer = setInterval(tick, TICK_MS);
  return () => {
    clearInterval(timer);
    stopOpening();
  };
}
