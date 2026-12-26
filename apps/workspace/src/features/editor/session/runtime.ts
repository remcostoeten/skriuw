import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { type NoteTarget, boundedNoteTarget } from "../note-target";
import type { VimHost } from "../vim/plugin";
import { type BoundedWindow, createBoundedWindow } from "./bounded-window";
import { assembleEditorPlugins } from "./editor-plugins";
import { type NoteSaving, createNoteSaving } from "./note-saving";
import { createRemoteAdoption } from "./remote-adoption";
import { type EditorSession, type EditorSurface, createEditorSession } from "./session";
import { type EditorJumps, createEditorVimHost } from "./vim-host";

export type EditorRuntime = {
  session: EditorSession;
  boundedWindow: BoundedWindow;
  saving: NoteSaving;
  adoptRecord: ReturnType<typeof createRemoteAdoption>["adoptRecord"];
  vimHost: VimHost;
  jumps: EditorJumps;
  scheduleSearchRefresh: () => void;
  cancelSearchRefresh: () => boolean;
  noteTarget: () => NoteTarget | null;
};

const BOUNDED_SEARCH_REFRESH_MS = 150;

type Options = {
  store: RendererStore;
  surface: EditorSurface;
  onSaveFailures: (noteIds: ReadonlySet<string>) => void;
};

/**
 * Wires the parts of one editor that outlive every render: saving and
 * recovery, the bounded window, remote adoption and the plugin stack.
 */
export function createEditorRuntime({ store, surface, onSaveFailures }: Options): EditorRuntime {
  const session = createEditorSession(store, surface);
  const boundedWindow = createBoundedWindow(session);
  const saving = createNoteSaving(session, {
    adoptRecord: (noteId, record) => adoption.adoptRecord(noteId, record),
    onFailures: onSaveFailures,
  });
  const adoption = createRemoteAdoption(session, boundedWindow, saving.schedulePendingSave);
  const jumps: EditorJumps = { jumpToLine: () => undefined, documentEdge: () => undefined };
  const vimHost = createEditorVimHost(session, boundedWindow, saving, jumps);
  session.plugins = assembleEditorPlugins(session, vimHost);
  let searchTimer: number | null = null;

  function cancelSearchRefresh(): boolean {
    if (searchTimer === null) return false;
    window.clearTimeout(searchTimer);
    searchTimer = null;
    return true;
  }

  function scheduleSearchRefresh(): void {
    cancelSearchRefresh();
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      const entry = session.activeEntry();
      if (!session.search?.searchOpen || !entry?.bounded) return;
      boundedWindow.rebuildSearchState(entry);
      session.search.syncMatchInfo();
    }, BOUNDED_SEARCH_REFRESH_MS);
  }

  function noteTarget(): NoteTarget | null {
    const view = session.view;
    const entry = session.activeEntry();
    if (!view || !entry) return null;
    if (!entry.bounded) return view;
    return boundedNoteTarget(entry.bounded, () => {
      entry.wholeSelected = false;
      boundedWindow.install(entry, true);
      if (session.search?.searchOpen) scheduleSearchRefresh();
      else entry.searchState = null;
      saving.schedulePendingSave();
    });
  }

  return {
    session,
    boundedWindow,
    saving,
    adoptRecord: adoption.adoptRecord,
    vimHost,
    jumps,
    scheduleSearchRefresh,
    cancelSearchRefresh,
    noteTarget,
  };
}
