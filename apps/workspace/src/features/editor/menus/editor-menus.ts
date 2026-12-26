import type { EditorView } from "prosemirror-view";
import type { RefObject } from "react";
import { type AnnotationController, createAnnotationController } from "../annotations/controller";
import { type LinkController, createLinkController } from "../links/controller";
import { closedLinkMenu, linkAtCursor } from "../links/menu";
import type { EditorRuntime } from "../session/runtime";
import { type BubbleController, createBubbleController } from "./bubble-controller";
import { type EditorMenuStore, createEditorMenuStore } from "./menu-store";

export type EditorMenuHosts = {
  bubble: RefObject<HTMLDivElement | null>;
  link: RefObject<HTMLDivElement | null>;
  annotation: RefObject<HTMLDivElement | null>;
};

export type EditorMenus = {
  store: EditorMenuStore;
  hosts: EditorMenuHosts;
  bubble: BubbleController;
  link: LinkController;
  annotation: AnnotationController;
  scheduleCaretMenus: (selectionSet: boolean) => void;
  cancelCaretMenus: () => void;
};

export function createEditorMenus(runtime: EditorRuntime, hosts: EditorMenuHosts): EditorMenus {
  const store = createEditorMenuStore();
  const bubble = createBubbleController(runtime, store);
  const link = createLinkController(runtime, {
    menus: store,
    menuHost: hosts.link,
    closeBubbleMenu: bubble.close,
  });
  const annotation = createAnnotationController(runtime, {
    menus: store,
    closeBubbleMenu: bubble.close,
  });
  let frame: number | null = null;
  let selectionMoved = false;

  function syncCaretMenus(view: EditorView): void {
    const { state } = view;
    const linkMenu = store.get("link");
    if (!linkMenu.editing) {
      const cursorLink = linkAtCursor(state);
      if (cursorLink) {
        link.cancelHoverClose();
        link.show(view, cursorLink, "caret");
      } else if (linkMenu.open && linkMenu.source !== "hover") {
        store.set("link", closedLinkMenu);
      }
    }
    if (selectionMoved) {
      selectionMoved = false;
      annotation.followSelection(state);
    }
  }

  /**
   * The caret's link and annotation menus are measured once per frame, like
   * the bubble menu, so typing inside a link or anchor neither forces a layout
   * right after `updateState` nor re-renders a menu for every key.
   */
  function scheduleCaretMenus(selectionSet: boolean): void {
    selectionMoved ||= selectionSet;
    if (frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      const view = runtime.session.view;
      if (view) syncCaretMenus(view);
    });
  }

  function cancelCaretMenus(): void {
    selectionMoved = false;
    if (frame === null) return;
    window.cancelAnimationFrame(frame);
    frame = null;
  }

  return { store, hosts, bubble, link, annotation, scheduleCaretMenus, cancelCaretMenus };
}
