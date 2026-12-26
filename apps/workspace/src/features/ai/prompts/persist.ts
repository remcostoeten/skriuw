import { t } from "@/shared/i18n/translate";
import type { WorkspacePrompt } from "@skriuw/renderer-core/contracts/workspace";
import { showToast } from "@/shared/ui/toast";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { commitOperations } from "@/store/commit";

function reportRejection(action: string) {
  return (error: unknown) => {
    console.error(`${action} rejected`, error);
  };
}

export function savePrompt(store: RendererStore, prompt: WorkspacePrompt): void {
  void commitOperations(store, [{ type: "set_prompt", prompt }]).catch(
    reportRejection("save prompt"),
  );
}

/**
 * Deleting a prompt goes through the same delete-then-offer-undo path as the
 * sidebar: the record is the whole undo payload, so restoring it is one
 * ordinary upsert rather than a special resurrection route.
 */
export function deletePrompt(store: RendererStore, prompt: WorkspacePrompt): void {
  void commitOperations(store, [{ type: "delete_prompt", id: prompt.id }]).catch(
    reportRejection("delete prompt"),
  );
  showToast({
    message:
      prompt.builtInId === null
        ? t("ai.promptDeleted", { name: prompt.name })
        : t("ai.promptReset", { name: prompt.name }),
    action: {
      label: t("ai.undo"),
      run: () => savePrompt(store, prompt),
    },
  });
}
