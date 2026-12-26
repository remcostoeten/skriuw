import { useT } from "@/shared/i18n/use-t";
import { memo, useMemo, useRef } from "react";
import { rendersRawEditor } from "@/features/editor/editor-mode";
import { NoteEditor } from "@/features/editor/note-editor";
import { LazyRawMarkdownEditor } from "@/features/editor/raw-markdown-editor-loader";
import { NotePropertiesShelf } from "@/features/note-chrome/note-properties-shelf";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { IconStack } from "@/shared/empty-state/illustrations";
import { WaypointsIcon } from "@/shared/icons/static";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { NoteCover } from "@/features/note-chrome/note-cover";
import { UnlockPane } from "@/features/lock/unlock-pane";
import { isNoteSealed } from "@/features/lock/lock";
import { InsertMediaAccessory } from "@/features/editor/media";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import { COMPACT_VIEWPORT_QUERY } from "@/shared/viewport/queries";
import { usesTypewriterScrolling } from "@/features/settings/settings-model";

type Props = {
  store: RendererStore;
  selectNoteId?: (state: RendererState) => string | null;
  emptyMessage?: string;
};

function selectStoreActiveNote(state: RendererState): string | null {
  return state.activeNoteId;
}

function selectTypewriterScrolling(state: RendererState): boolean {
  return usesTypewriterScrolling(state.settings);
}

export const EditorHost = memo(function EditorHost({
  store,
  selectNoteId = selectStoreActiveNote,
  emptyMessage,
}: Props) {
  const t = useT();
  const selectRawMode = useMemo(
    () => (state: RendererState) => {
      const noteId = selectNoteId(state);
      if (noteId === null) {
        return false;
      }
      return rendersRawEditor(state, noteId);
    },
    [selectNoteId],
  );
  const noteId = useRendererSelector(store, selectNoteId);
  const selectSealed = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected !== null && isNoteSealed(state, selected);
    },
    [selectNoteId],
  );
  const isSealed = useRendererSelector(store, selectSealed);
  const selectEditableNoteId = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      return selected !== null && isNoteSealed(state, selected) ? null : selected;
    },
    [selectNoteId],
  );
  const selectRichNoteId = useMemo(
    () => (state: RendererState) => {
      const selected = selectEditableNoteId(state);
      return selected !== null && rendersRawEditor(state, selected) ? null : selected;
    },
    [selectEditableNoteId],
  );
  const selectHasCover = useMemo(
    () => (state: RendererState) => {
      const selected = selectNoteId(state);
      if (selected === null) {
        return false;
      }
      const node = state.sourceNodes.get(selected);
      return node?.coverImageId != null || node?.coverGradient != null;
    },
    [selectNoteId],
  );
  const hasCover = useRendererSelector(store, selectHasCover);
  const isRawMode = useRendererSelector(store, selectRawMode);
  const typewriter = useRendererSelector(store, selectTypewriterScrolling);
  const compact = useMediaQuery(COMPACT_VIEWPORT_QUERY);
  const hostRef = useRef<HTMLDivElement>(null);
  const hasActiveNote = noteId !== null;
  const showsEditor = hasActiveNote && !isSealed;
  return (
    <div
      ref={hostRef}
      className="editor-scroll h-full min-w-0 overflow-y-auto bg-theme-editor"
      data-typewriter={typewriter ? "on" : "off"}
    >
      <div className={showsEditor ? "relative w-full" : "hidden"}>
        {showsEditor && <NoteCover store={store} selectNoteId={selectEditableNoteId} />}
        <div
          className={`editor-column mx-auto w-[calc(100%_-_6rem)] max-w-[72ch]${hasCover ? "" : " pt-8"}`}
        >
          {showsEditor && <NotePropertiesShelf store={store} selectNoteId={selectEditableNoteId} />}
          <div className={isRawMode ? "hidden" : undefined}>
            <NoteEditor store={store} selectNoteId={selectRichNoteId} />
          </div>
          {isRawMode && <LazyRawMarkdownEditor store={store} selectNoteId={selectEditableNoteId} />}
        </div>
      </div>
      {compact && showsEditor && !isRawMode && <InsertMediaAccessory hostRef={hostRef} />}
      {hasActiveNote && isSealed && <UnlockPane store={store} noteId={noteId} />}
      {!hasActiveNote && (
        <div className="flex h-full items-center justify-center p-8">
          <EmptyState
            colors={EMPTY_STATE_COLORS}
            illustration={<IconStack icon={<WaypointsIcon />} />}
            title={t("shell.noNoteSelected")}
            description={emptyMessage ?? t("shell.selectNote")}
            className="max-w-md"
          />
        </div>
      )}
    </div>
  );
});
