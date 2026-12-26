import { useCallback, useMemo } from "react";
import "./history.css";
import { useRouteFocus, useRouteHistoryVersion } from "@/shared/routing/app-route";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import { activateNote } from "@/features/notes/navigation";
import { isNoteSealed } from "@/features/lock/lock";
import { EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { ActivityIllustration } from "@/shared/empty-state/illustrations";
import { ChevronLeftIcon } from "@/shared/icons/static";
import { formatRelativeTime } from "@/shared/format/relative-time";
import { useT } from "@/shared/i18n/use-t";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import { settingsPress, settingsTransition } from "@/shared/ui/settings-controls";
import { cn } from "@skriuw/shared/helpers/cn";
import { VersionHistoryPanel } from "./version-history-panel";
import { projectVersionList, readableHistoryHeaders } from "./versions/model";

type Props = {
  store: RendererStore;
};

function selectSourceNodes(state: RendererState) {
  return state.sourceNodes;
}

export function HistoryView({ store }: Props) {
  const t = useT();
  const noteId = useRouteFocus();
  const requestedVersionId = useRouteHistoryVersion();
  const sourceNodes = useRendererSelector(store, selectSourceNodes);
  const headers = useRendererSelector(
    store,
    useCallback((state: RendererState) => readableHistoryHeaders(state, noteId), [noteId]),
  );
  const sealed = useRendererSelector(
    store,
    useCallback((state: RendererState) => noteId !== null && isNoteSealed(state, noteId), [noteId]),
  );
  const versions = useMemo(() => projectVersionList(headers), [headers]);
  const title = noteId === null ? null : (sourceNodes.get(noteId)?.title ?? t("history.untitled"));
  const latest = versions[0];

  function backToNote(): void {
    if (noteId !== null) {
      activateNote(store, noteId);
    }
    window.location.hash = appRouteHash("notes");
  }

  return (
    <main
      className="history-page col-[2/-1] grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] bg-theme-editor"
      aria-labelledby="history-title"
    >
      <header
        data-tauri-drag-region
        className="relative flex h-[52px] items-center gap-3 border-b border-theme-divider pl-3"
      >
        <button
          type="button"
          onClick={backToNote}
          aria-keyshortcuts="Escape"
          className={cn(
            "flex h-[30px] shrink-0 cursor-pointer items-center gap-1 rounded-[7px] border-0 bg-transparent pr-2.5 pl-1.5 text-[12.5px] text-theme-secondary hover:bg-theme-hover hover:text-foreground",
            settingsTransition,
            settingsPress,
          )}
        >
          <ChevronLeftIcon size={15} />
          {t("history.backToNote")}
        </button>
        <span aria-hidden className="h-4 w-px shrink-0 bg-theme-divider" />
        <h1
          id="history-title"
          className="m-0 flex min-w-0 items-baseline gap-2 text-[15px] font-medium tracking-[-0.01em] text-foreground"
        >
          <span className="truncate">{title ?? t("history.versionHistory")}</span>
          {title !== null && (
            <span className="shrink-0 text-[12.5px] font-normal tracking-normal text-theme-secondary">
              {t("history.history")}
            </span>
          )}
        </h1>
        <p className="m-0 min-w-0 flex-1 truncate text-[12.5px] tabular-nums text-theme-dim max-[720px]:hidden">
          {latest
            ? t("history.revisionsLatest", {
                count: versions.length,
                time: formatRelativeTime(latest.createdAt),
              })
            : sealed
              ? t("history.locked")
              : t("history.noRevisionsYet")}
        </p>
        <WindowControlsSlot className="ml-auto" />
      </header>

      {noteId !== null && versions.length > 0 ? (
        <VersionHistoryPanel
          key={noteId}
          store={store}
          noteId={noteId}
          versions={versions}
          requestedVersionId={requestedVersionId}
          onBack={backToNote}
        />
      ) : (
        <div className="grid place-items-center px-6">
          <EmptyState
            colors={EMPTY_STATE_COLORS}
            illustration={<ActivityIllustration />}
            title={sealed ? t("history.noteIsLocked") : t("history.noRevisionsYet")}
            description={sealed ? t("history.unlockDescription") : t("history.captureDescription")}
          />
        </div>
      )}
    </main>
  );
}
