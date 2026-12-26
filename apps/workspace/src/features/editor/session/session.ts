import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { RefObject } from "react";
import type { NoteAnnotationDecorationInputs } from "../annotations/decorations";
import type { DragHandleController } from "../blocks/drag-handle";
import type { CachedNote } from "../document/cached-note";
import { preparedEditorDocuments } from "../document/prepared";
import { EDITOR_WORKING_SET_LIMIT, EditorWorkingSet } from "../document/working-set";
import type { useEditorSearch } from "../search/use-search";

export type EditorSurface = {
  before: RefObject<HTMLDivElement | null>;
  after: RefObject<HTMLDivElement | null>;
  accessible: RefObject<HTMLTextAreaElement | null>;
};

/**
 * The mutable state one mounted editor shares between saving, the bounded
 * window, menus and the view. It lives outside React state because the
 * keystroke path reads and writes it without rendering.
 */
export type EditorSession = {
  store: RendererStore;
  surface: EditorSurface;
  view: EditorView | null;
  activeNoteId: string | null;
  cache: EditorWorkingSet<CachedNote>;
  dirtyNoteIds: Set<string>;
  composing: boolean;
  pendingWindowStart: number | null;
  pendingRemoteNoteId: string | null;
  scrollHost: HTMLElement | null;
  scrollTop: number;
  viewportHeight: number;
  dragHandle: DragHandleController | null;
  /** Drops a scroll measurement still waiting for its frame; true when one was. */
  cancelScrollSettle: () => boolean;
  annotationInputs: NoteAnnotationDecorationInputs;
  search: ReturnType<typeof useEditorSearch> | null;
  plugins: Plugin[];
  preparedDocuments: ReturnType<typeof preparedEditorDocuments>;
  activeEntry: () => CachedNote | null;
  pruneWorkingSet: () => void;
};

export function createEditorSession(store: RendererStore, surface: EditorSurface): EditorSession {
  const session: EditorSession = {
    store,
    surface,
    view: null,
    activeNoteId: null,
    cache: new EditorWorkingSet<CachedNote>(EDITOR_WORKING_SET_LIMIT),
    dirtyNoteIds: new Set(),
    composing: false,
    pendingWindowStart: null,
    pendingRemoteNoteId: null,
    scrollHost: null,
    scrollTop: 0,
    viewportHeight: 0,
    dragHandle: null,
    cancelScrollSettle: () => false,
    annotationInputs: { noteId: null, activeThreadId: "", resolvedThreadIds: new Set() },
    search: null,
    plugins: [],
    preparedDocuments: preparedEditorDocuments(store),
    activeEntry: () =>
      session.activeNoteId ? (session.cache.get(session.activeNoteId) ?? null) : null,
    pruneWorkingSet: () => {
      const protectedIds = new Set(session.dirtyNoteIds);
      if (session.activeNoteId) protectedIds.add(session.activeNoteId);
      session.cache.prune(protectedIds);
    },
  };
  return session;
}
