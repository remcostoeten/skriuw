import { toastActionIsAvailable } from "@/shared/ui/toast";
import { AllSelection, NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { isTableCommandAvailable } from "../blocks/table-commands";
import { openExcalidrawNode } from "../excalidraw/nodeview";
import { activateProvidedNode } from "../extensions";
import type { EditorMenus } from "../menus/editor-menus";
import type { SlashMenuController } from "../menus/use-slash-menu";
import { readSelection } from "../navigation/jump-target";
import { WINDOW_SHIFT } from "../session/bounded-window";
import type { EditorRuntime } from "../session/runtime";

type Options = {
  runtime: EditorRuntime;
  menus: EditorMenus;
  slash: SlashMenuController;
  openTableMenu: (view: EditorView, position: number, x: number, y: number) => boolean;
};

export function createKeyDownHandler({ runtime, menus, slash, openTableMenu }: Options) {
  const { session, boundedWindow, saving } = runtime;

  function handleBoundedKey(view: EditorView, event: KeyboardEvent): boolean | null {
    const entry = session.activeEntry();
    const bounded = entry?.bounded;
    if (!entry || !bounded) return null;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "a") {
      entry.wholeSelected = true;
      view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
      return true;
    }
    if (mod && event.key.toLowerCase() === "z") {
      const changed = event.shiftKey ? bounded.redo() : bounded.undo();
      if (changed) {
        boundedWindow.rebuildSearchState(entry);
        boundedWindow.install(entry, true);
        saving.schedulePendingSave();
      }
      return changed;
    }
    if (mod || event.altKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return null;
    const selection = readSelection(view.state, bounded.windowStart());
    const atEnd =
      event.key === "ArrowDown" &&
      bounded.windowEnd() < bounded.blockCount() &&
      selection.blockIndex >= bounded.windowEnd() - 1;
    const atStart =
      event.key === "ArrowUp" &&
      bounded.windowStart() > 0 &&
      selection.blockIndex <= bounded.windowStart();
    const growing =
      (atEnd && bounded.windowEnd() < bounded.targetEnd()) ||
      (atStart && bounded.windowStart() > bounded.targetStart());
    if (growing) {
      boundedWindow.growth.flush();
      return false;
    }
    if (atEnd || atStart) {
      boundedWindow.move(entry, bounded.windowStart() + (atEnd ? WINDOW_SHIFT : -WINDOW_SHIFT));
      return true;
    }
    return null;
  }

  function focusOpenMenu(event: KeyboardEvent): boolean {
    const annotationMenu = menus.store.get("annotation");
    if (annotationMenu.open && !annotationMenu.composing) {
      const input = menus.hosts.annotation.current?.querySelector(
        ".annotation-menu-composer textarea",
      );
      if (input instanceof HTMLTextAreaElement) {
        event.preventDefault();
        input.focus();
        return true;
      }
    }
    if (slash.isOpen()) return false;
    const linkMenu = menus.store.get("link");
    if (linkMenu.open && !linkMenu.editing) {
      const first = menus.hosts.link.current?.querySelector("button");
      if (first instanceof HTMLButtonElement) {
        event.preventDefault();
        menus.link.cancelHoverClose();
        first.focus();
        return true;
      }
    }
    if (menus.store.get("bubble").open) {
      const first = menus.hosts.bubble.current?.querySelector("button");
      if (first instanceof HTMLButtonElement) {
        event.preventDefault();
        first.focus();
        return true;
      }
    }
    return false;
  }

  return function handleKeyDown(view: EditorView, event: KeyboardEvent): boolean {
    const mod = event.metaKey || event.ctrlKey;
    if (
      isTableCommandAvailable(view.state) &&
      (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
    ) {
      event.preventDefault();
      const position = view.state.selection.from;
      const coords = view.coordsAtPos(position);
      return openTableMenu(view, position, coords.left, coords.bottom);
    }
    if (toastActionIsAvailable() && mod && event.shiftKey && event.key.toLowerCase() === "z") {
      return true;
    }
    const handled = handleBoundedKey(view, event);
    if (handled !== null) return handled;
    if (!mod && !event.shiftKey && event.key === "Tab" && focusOpenMenu(event)) return true;
    if (!mod && event.key === "Enter") {
      const { selection } = view.state;
      if (
        selection instanceof NodeSelection &&
        (openExcalidrawNode(selection.node) || activateProvidedNode(session.store, selection.node))
      ) {
        return true;
      }
      if (selection instanceof NodeSelection && selection.node.type.name === "media") {
        const dom = view.nodeDOM(selection.from);
        const action = dom instanceof HTMLElement ? dom.querySelector("button") : null;
        if (action) {
          event.preventDefault();
          action.focus();
          return true;
        }
      }
    }
    if (event.key === "Escape" && menus.store.get("bubble").open) {
      event.preventDefault();
      menus.bubble.cancel(view);
      return true;
    }
    return slash.handleKeyDown(view, event);
  };
}
