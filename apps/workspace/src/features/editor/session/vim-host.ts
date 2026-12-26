import { closeTab } from "@/features/workspace-layout/panes";
import { noop } from "@skriuw/shared/helpers/noop";
import { opensNotesInTabs } from "@skriuw/renderer-core/settings/open-notes-in-tabs";
import { usesVimMode } from "@/features/settings/settings-model";
import type { DocumentEdge } from "../navigation/document-edges";
import type { VimHost } from "../vim/plugin";
import { type BoundedWindow, WINDOW_SHIFT } from "./bounded-window";
import type { NoteSaving } from "./note-saving";
import type { EditorSession } from "./session";

/** Jumps the mounted editor component owns, bound after the session exists. */
export type EditorJumps = {
  jumpToLine: (line: number) => void;
  documentEdge: (edge: DocumentEdge) => void;
};

export function createEditorVimHost(
  session: EditorSession,
  boundedWindow: BoundedWindow,
  saving: NoteSaving,
  jumps: EditorJumps,
): VimHost {
  const { store } = session;

  function stepBoundedHistory(direction: "undo" | "redo"): boolean {
    const entry = session.activeEntry();
    if (!entry?.bounded) return false;
    if (entry.bounded[direction]()) {
      boundedWindow.rebuildSearchState(entry);
      boundedWindow.install(entry, true);
      saving.schedulePendingSave();
    }
    return true;
  }

  return {
    enabled: () => usesVimMode(store.getState().settings),
    noteKey: () => session.activeNoteId,
    undo: () => stepBoundedHistory("undo"),
    redo: () => stepBoundedHistory("redo"),
    write: () => saving.writeNow(),
    quit: () => {
      const noteId = session.activeNoteId;
      if (noteId && opensNotesInTabs(store.getState().settings)) closeTab(store, noteId);
    },
    jumpToLine: (line) => jumps.jumpToLine(line),
    documentEdge: (edge) => {
      if (!session.activeEntry()?.bounded) return false;
      jumps.documentEdge(edge);
      return true;
    },
    windowStep: (direction) => {
      const entry = session.activeEntry();
      const bounded = entry?.bounded;
      if (!entry || !bounded) return false;
      const growing =
        direction === 1
          ? bounded.windowEnd() < bounded.targetEnd()
          : bounded.windowStart() > bounded.targetStart();
      if (growing) {
        boundedWindow.growth.flush();
        return true;
      }
      const canShift =
        direction === 1 ? bounded.windowEnd() < bounded.blockCount() : bounded.windowStart() > 0;
      if (!canShift) return false;
      boundedWindow.move(entry, bounded.windowStart() + direction * WINDOW_SHIFT);
      return true;
    },
    scrollContainer: () => session.scrollHost,
    clipboard: {
      write: (text) => {
        void navigator.clipboard?.writeText(text).catch(noop);
      },
      read: () => navigator.clipboard?.readText().catch(() => "") ?? Promise.resolve(""),
    },
  };
}
