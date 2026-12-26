import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { setNoteAnnotationDecorations } from "../annotations/decorations";
import {
  BOUNDED_BLOCK_LIMIT,
  type BoundedDocument,
  topLevelTextPosition,
} from "../document/bounded";
import { type CachedNote, createEditorState, createSearchState } from "../document/cached-note";
import { createWindowGrowth, restoreViewport } from "../document/window-growth";
import { readSelection } from "../navigation/jump-target";
import { followSearchDocument, getSearchState, searchPluginKey, setSearch } from "../search/plugin";
import { carryVimState } from "../vim/plugin";
import type { EditorSession } from "./session";
import { t } from "@/shared/i18n/translate";

export const VIRTUAL_BLOCK_HEIGHT = 32;

export const WINDOW_SHIFT = Math.floor(BOUNDED_BLOCK_LIMIT / 2);

export type BoundedWindow = ReturnType<typeof createBoundedWindow>;

export function createBoundedWindow(session: EditorSession) {
  let surfaceKey = "";

  const growth = createWindowGrowth({
    view: () => session.view,
    bounded: () => session.activeEntry()?.bounded ?? null,
    scrollHost: () => session.scrollHost,
    paused: () =>
      session.composing ||
      (session.view?.composing ?? false) ||
      session.dragHandle?.isDragging() === true,
    installed: (state) => {
      const entry = session.activeEntry();
      if (!entry) return;
      entry.state = state;
      syncSurface(entry);
    },
  });

  function restoreScrollTop(scrollTop: number): void {
    const scrollHost = session.scrollHost;
    // Writing scrollTop forces a synchronous layout, so an unchanged offset is not written.
    if (!scrollHost || scrollTop === session.scrollTop) return;
    scrollHost.scrollTop = scrollTop;
    session.scrollTop = scrollHost.scrollTop;
  }

  function syncSurface(entry: CachedNote): void {
    const bounded = entry.bounded;
    const view = session.view;
    const { before, after, accessible } = session.surface;
    if (!bounded || !view) {
      surfaceKey = "";
      before.current?.style.setProperty("height", "0px");
      after.current?.style.setProperty("height", "0px");
      view?.dom.removeAttribute("aria-describedby");
      view?.dom.removeAttribute("aria-label");
      if (accessible.current) {
        accessible.current.disabled = true;
        accessible.current.tabIndex = -1;
      }
      return;
    }
    const nextKey = `${bounded.windowStart()}:${bounded.windowEnd()}:${bounded.blockCount()}`;
    if (nextKey === surfaceKey) return;
    surfaceKey = nextKey;
    if (accessible.current) {
      accessible.current.disabled = false;
      accessible.current.tabIndex = 0;
    }
    before.current?.style.setProperty(
      "height",
      `${bounded.windowStart() * VIRTUAL_BLOCK_HEIGHT}px`,
    );
    after.current?.style.setProperty(
      "height",
      `${(bounded.blockCount() - bounded.windowEnd()) * VIRTUAL_BLOCK_HEIGHT}px`,
    );
    view.dom.setAttribute(
      "aria-label",
      t("editor.windowedEditor", {
        start: bounded.targetStart() + 1,
        end: bounded.targetEnd(),
        total: bounded.blockCount(),
      }),
    );
  }

  function rebuildSearchState(entry: CachedNote): void {
    const bounded = entry.bounded;
    if (!bounded) return;
    const followed = entry.searchState
      ? followSearchDocument(entry.searchState, bounded.fullDocument())
      : null;
    if (followed) {
      entry.searchState = followed;
      return;
    }
    const previous = entry.searchState
      ? getSearchState({
          state: entry.searchState,
          dispatch: () => undefined,
          focus: () => undefined,
        })
      : undefined;
    let state = createSearchState(bounded.fullDocument());
    if (previous?.term) {
      state = state.apply(
        state.tr.setMeta(searchPluginKey, {
          term: previous.term,
          options: previous.options,
          current: previous.current,
        }),
      );
    }
    entry.searchState = state;
  }

  function install(entry: CachedNote, focus: boolean, rebuild = true): void {
    const bounded = entry.bounded;
    const view = session.view;
    if (!bounded || !view) return;
    if (rebuild) {
      entry.state = carryVimState(
        entry.state,
        createEditorState(bounded.windowDocument(), session.plugins),
      );
      const remembered = bounded.selection();
      if (
        remembered &&
        remembered.blockIndex >= bounded.windowStart() &&
        remembered.blockIndex < bounded.windowEnd()
      ) {
        const position = topLevelTextPosition(
          entry.state.doc,
          remembered.blockIndex - bounded.windowStart(),
          remembered.offset,
        );
        entry.state = entry.state.apply(
          entry.state.tr.setSelection(TextSelection.create(entry.state.doc, position)),
        );
      }
    }
    view.updateState(entry.state);
    const searchState = entry.searchState
      ? getSearchState({
          state: entry.searchState,
          dispatch: () => undefined,
          focus: () => undefined,
        })
      : undefined;
    if (searchState?.term) {
      setSearch(view, searchState.term, searchState.options);
      entry.state = view.state;
    }
    // A rebuilt window starts from a fresh plugin state, so anchors would sit
    // unpainted until the next store change without pushing appearance back in.
    setNoteAnnotationDecorations(view, session.activeNoteId, session.annotationInputs);
    entry.state = view.state;
    syncSurface(entry);
    if (focus) view.focus();
  }

  function move(entry: CachedNote, requestedStart: number): void {
    const bounded = entry.bounded;
    if (!bounded) return;
    if (session.composing) {
      session.pendingWindowStart = requestedStart;
      return;
    }
    const view = session.view;
    if (view?.hasFocus()) {
      bounded.rememberSelection(readSelection(view.state, bounded.windowStart()));
    }
    if (bounded.moveWindow(requestedStart)) {
      install(entry, view?.hasFocus() ?? false);
    }
  }

  /**
   * Shows a bounded note from the block at the top of its remembered viewport,
   * rendering only what fills the screen and growing the rest when idle
   * (ADR-0060).
   */
  function present(entry: CachedNote, bounded: BoundedDocument): void {
    const view = session.view;
    const scrollHost = session.scrollHost;
    if (!view) return;
    const viewport = bounded.viewport();
    const selection = bounded.selection();
    const narrowed = bounded.narrowWindow(
      viewport?.blockIndex ?? bounded.targetStart(),
      session.viewportHeight,
    );
    install(entry, false, narrowed);
    const restored =
      viewport !== null &&
      scrollHost !== null &&
      restoreViewport(view, scrollHost, viewport, bounded.windowStart());
    if (restored && scrollHost) session.scrollTop = scrollHost.scrollTop;
    else restoreScrollTop(entry.scrollTop);
    growth.start(selection);
  }

  /**
   * The annotation effect skips a switch because its inputs belong to the
   * incoming note, so the note is painted here once its state is installed.
   * The switch closed the annotation menu, so no thread is active. Applied
   * outside dispatchTransaction so painting cannot reopen a caret menu.
   */
  function paintIncomingAnnotations(view: EditorView, entry: CachedNote): void {
    setNoteAnnotationDecorations(
      {
        get state() {
          return view.state;
        },
        dispatch: (transaction) => view.updateState(view.state.apply(transaction)),
      },
      session.activeNoteId,
      { ...session.annotationInputs, activeThreadId: "" },
    );
    entry.state = view.state;
  }

  return {
    growth,
    restoreScrollTop,
    syncSurface,
    rebuildSearchState,
    install,
    move,
    present,
    paintIncomingAnnotations,
  };
}
