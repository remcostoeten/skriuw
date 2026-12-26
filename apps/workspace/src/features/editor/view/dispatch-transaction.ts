import { AllSelection, type Transaction } from "prosemirror-state";
import { REMOTE_APPLY_META } from "../document/remote-merge";
import type { EditorMenus } from "../menus/editor-menus";
import type { SlashMenuController } from "../menus/use-slash-menu";
import { readSelection } from "../navigation/jump-target";
import type { EditorRuntime } from "../session/runtime";

export function createDispatchTransaction(
  runtime: EditorRuntime,
  menus: EditorMenus,
  slash: SlashMenuController,
): (transaction: Transaction) => void {
  const { session, boundedWindow, saving, scheduleSearchRefresh } = runtime;
  return function dispatchTransaction(transaction: Transaction): void {
    const view = session.view;
    const entry = session.activeEntry();
    if (!view || !entry) return;
    const next = view.state.apply(transaction);
    const remote = transaction.getMeta(REMOTE_APPLY_META) === true;
    view.updateState(next);
    entry.state = next;
    if (entry.bounded) {
      entry.bounded.rememberSelection(readSelection(next, entry.bounded.windowStart()));
      const replaceWholeDocument = entry.wholeSelected && transaction.docChanged;
      if (transaction.selectionSet && !transaction.docChanged) {
        entry.wholeSelected = next.selection instanceof AllSelection;
      }
      if (transaction.docChanged && !remote) {
        if (replaceWholeDocument) {
          entry.bounded.replaceWholeWindow(next.doc, Date.now());
        } else {
          entry.bounded.replaceWindow(next.doc, Date.now());
        }
        entry.wholeSelected = false;
        if (session.search?.searchOpen) scheduleSearchRefresh();
        else entry.searchState = null;
        boundedWindow.syncSurface(entry);
      }
    }
    if (transaction.docChanged && !remote) saving.schedulePendingSave();
    if (transaction.docChanged && session.search?.searchOpen && (remote || !entry.bounded)) {
      session.search.syncMatchInfo();
    }
    if (transaction.docChanged) session.dragHandle?.hide();
    menus.bubble.follow(next);
    menus.scheduleCaretMenus(transaction.selectionSet);
    slash.follow(view, next);
  };
}
