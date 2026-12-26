import type { EditorState } from "prosemirror-state";
import { topLevelBlockAtPosition } from "../document/bounded";
import type { EditorRuntime } from "../session/runtime";
import { type EditorSearchTarget, getSearchState, setSearch } from "./plugin";

/**
 * The document find and replace runs against: the view itself, or a detached
 * state over the whole note while only a window of it is rendered.
 */
export function createSearchTarget(runtime: EditorRuntime): () => EditorSearchTarget | null {
  const { session, boundedWindow, saving, cancelSearchRefresh } = runtime;
  return function getSearchTarget(): EditorSearchTarget | null {
    const view = session.view;
    const entry = session.activeEntry();
    if (!view || !entry?.bounded) return view;
    const refreshPending = cancelSearchRefresh();
    if (!entry.searchState || refreshPending) boundedWindow.rebuildSearchState(entry);
    if (!entry.searchState) return view;
    return {
      get state() {
        return entry.searchState as EditorState;
      },
      dispatch(transaction) {
        const current = entry.searchState;
        if (!current) return;
        entry.searchState = current.apply(transaction);
        if (transaction.docChanged) {
          entry.bounded?.replaceFullDocument(entry.searchState.doc, Date.now());
          boundedWindow.install(entry, true);
          saving.schedulePendingSave();
        } else {
          const searchState = getSearchState(this);
          if (searchState) {
            setSearch(view, searchState.term, searchState.options);
            entry.state = view.state;
          }
        }
      },
      focus: () => view.focus(),
      revealPosition(position) {
        const bounded = entry.bounded;
        if (!bounded) return;
        const block = topLevelBlockAtPosition(bounded.fullDocument(), position);
        if (bounded.revealBlock(block)) boundedWindow.install(entry, true);
      },
    };
  };
}
