import { useMemo } from "react";
import { EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { IconStack } from "@/shared/empty-state/illustrations";
import { LockIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { settingsButton, settingsButtonPrimary } from "@/shared/ui/settings-controls";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { secretNoun } from "./state/model";
import { requestSessionUnlock } from "./session/node-lock";
import { useT } from "@/shared/i18n/use-t";

type Props = {
  store: RendererStore;
  noteId: string;
  focusOnOpen?: boolean;
};

function selectLock(state: RendererState) {
  return state.noteLock;
}

/**
 * Stands in for the editor while a locked note's body is withheld. The editor
 * never mounts behind it, so nothing can save over the sealed body.
 */
export function UnlockPane({ store, noteId, focusOnOpen = true }: Props) {
  const t = useT();
  const lock = useRendererSelector(store, selectLock);
  const selectTitle = useMemo(
    () => (state: RendererState) => state.nodes.get(noteId)?.title ?? "",
    [noteId],
  );
  const title = useRendererSelector(store, selectTitle);
  return (
    <div className="flex h-full items-center justify-center p-8" data-testid="unlock-pane">
      <EmptyState
        colors={EMPTY_STATE_COLORS}
        illustration={<IconStack icon={<LockIcon />} />}
        title={title ? t("lock.titleIsLocked", { title }) : t("lock.thisNoteIsLocked")}
        description={
          lock.configured
            ? t("lock.enterSecretToRead", { noun: secretNoun(lock.kind) })
            : t("lock.lockedElsewhere")
        }
        className="max-w-md"
      >
        {lock.configured && (
          <button
            type="button"
            className={cn(settingsButton, settingsButtonPrimary)}
            onClick={requestSessionUnlock}
            autoFocus={focusOnOpen}
          >
            {t("lock.unlockNotesEllipsis")}
          </button>
        )}
      </EmptyState>
    </div>
  );
}
