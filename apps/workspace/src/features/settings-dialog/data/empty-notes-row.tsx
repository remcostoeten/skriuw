import { useT } from "@/shared/i18n/use-t";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import {
  describeEmptyNoteCount,
  findEmptyNoteIds,
  restoreEmptyNotes,
  trashEmptyNotes,
} from "@/features/notes/empty-notes";
import { showToast } from "@/shared/ui/toast";
import { SettingsRow, settingsButton } from "@/shared/ui/settings-controls";

type Props = {
  store: RendererStore;
};

function selectEmptyNoteCount(state: RendererState): number {
  return findEmptyNoteIds(state).length;
}

export function EmptyNotesRow({ store }: Props) {
  const t = useT();
  const count = useRendererSelector(store, selectEmptyNoteCount);

  function cleanUp(): void {
    void trashEmptyNotes(store).then((cleanup) => {
      if (cleanup.noteIds.length === 0) {
        return;
      }
      showToast({
        message: t("settingsData.movedDescribedToTrash", {
          description: describeEmptyNoteCount(cleanup.noteIds.length),
        }),
        action: { label: t("sidebar.undo"), run: () => restoreEmptyNotes(store, cleanup) },
      });
    });
  }

  return (
    <SettingsRow
      label={t("settingsData.emptyNotes")}
      detail={
        count === 0
          ? t("settingsData.noNotesWithoutContentPinnedLocked")
          : t("settingsData.movesToTrash", { description: describeEmptyNoteCount(count) })
      }
    >
      <button type="button" className={settingsButton} disabled={count === 0} onClick={cleanUp}>
        {t("settingsData.cleanUp")}
      </button>
    </SettingsRow>
  );
}
