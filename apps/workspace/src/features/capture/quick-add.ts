import { t } from "@/shared/i18n/translate";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { WorkspaceTask } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { takeQuickAddTasks } from "@/platform/runtime/commands";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";

export const QUICK_ADD_EVENT = "quick-add-task";

const MAX_TITLE_BYTES = 512;
const encoder = new TextEncoder();

/**
 * @name quickAddTask
 * @description A standalone open task for captured text, with whitespace
 * collapsed and the title cut to what a task record holds. Null when nothing
 * is left.
 *
 * @example
 * quickAddTask("  Call Sam  ", crypto.randomUUID(), Date.now());
 */
export function quickAddTask(text: string, id: string, at: number): WorkspaceTask | null {
  let title = text.replace(/\s+/g, " ").trim();
  while (encoder.encode(title).length > MAX_TITLE_BYTES) {
    title = Array.from(title).slice(0, -1).join("");
  }
  if (title.length === 0) return null;
  return {
    id,
    title,
    status: "todo",
    priority: "medium",
    dueDate: null,
    description: "",
    tagIds: [],
    assigneeIds: [],
    source: null,
    detachedAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * @name bindQuickAddTasks
 * @description Creates the tasks captured by the desktop quick add window or
 * command line, both those queued before startup and later ones, without
 * focusing or navigating the window.
 *
 * @example
 * const unlisten = await bindQuickAddTasks(store);
 */
export async function bindQuickAddTasks(store: RendererStore): Promise<UnlistenFn> {
  let queue = Promise.resolve();

  async function drain(): Promise<void> {
    for (const text of await takeQuickAddTasks()) {
      const task = quickAddTask(text, crypto.randomUUID(), Date.now());
      if (task === null) continue;
      await commitOperations(store, [{ type: "create_task", task }]);
      showToast({ message: t("capture.taskAdded"), description: task.title });
    }
  }

  function schedule(): void {
    queue = queue.then(drain).catch((error) => console.error("quick add failed", error));
  }

  const unlisten = await listen(QUICK_ADD_EVENT, schedule);
  schedule();
  return unlisten;
}
