import type { RefObject } from "react";
import type { EditorView } from "prosemirror-view";
import type { EditorMenuStore } from "../menus/menu-store";
import type { EditorRuntime } from "../session/runtime";
import {
  type LinkMenuSource,
  closedLinkMenu,
  linkAtCursor,
  linkInRange,
  linkMenuAnchor,
} from "./menu";
import { type LinkTarget, defaultLinkTarget, openLinkAt } from "./open";

const LINK_HOVER_CLOSE_MS = 200;

type LinkRange = { href: string; from: number; to: number };

type Options = {
  menus: EditorMenuStore;
  menuHost: RefObject<HTMLDivElement | null>;
  closeBubbleMenu: () => void;
};

export type LinkController = ReturnType<typeof createLinkController>;

export function createLinkController(
  runtime: EditorRuntime,
  { menus, menuHost, closeBubbleMenu }: Options,
) {
  const { session } = runtime;
  let hoverTimer: number | null = null;

  /**
   * The range the link editor would act on: the selection, or the link under a
   * collapsed caret. Null when there is nothing to link, which is also what
   * lets `mod+k` fall through to the command palette.
   */
  function editorRange(): LinkRange | null {
    const view = session.view;
    if (!view) return null;
    const { selection } = view.state;
    const cursorLink = selection.empty ? linkAtCursor(view.state) : null;
    const from = cursorLink ? cursorLink.from : selection.from;
    const to = cursorLink ? cursorLink.to : selection.to;
    if (from === to) return null;
    return {
      from,
      to,
      href: cursorLink ? cursorLink.href : linkInRange(view.state, from, to),
    };
  }

  /**
   * The link the open shortcut acts on: the one under the caret, or the first
   * one inside the selection. Null lets the binding fall through instead of
   * swallowing the key over plain text.
   */
  function hrefToOpen(): string | null {
    const range = editorRange();
    return range && range.href ? range.href : null;
  }

  function open(
    href: string,
    target: LinkTarget = defaultLinkTarget(session.store.getState().settings),
  ): void {
    openLinkAt(target, href).catch((error) => {
      console.error("open link rejected", error);
    });
  }

  function openUnderCaret(): void {
    const href = hrefToOpen();
    if (href) open(href);
  }

  function cancelHoverClose(): void {
    if (hoverTimer === null) return;
    window.clearTimeout(hoverTimer);
    hoverTimer = null;
  }

  function openEditor(): void {
    const view = session.view;
    const range = editorRange();
    if (!view || !range) return;
    closeBubbleMenu();
    cancelHoverClose();
    menus.set("link", {
      open: true,
      editing: true,
      source: "caret",
      href: range.href,
      from: range.from,
      to: range.to,
      ...linkMenuAnchor(view, range.from, range.to),
    });
  }

  function show(view: EditorView, range: LinkRange, source: LinkMenuSource): void {
    menus.set("link", {
      open: true,
      editing: false,
      source,
      href: range.href,
      from: range.from,
      to: range.to,
      ...linkMenuAnchor(view, range.from, range.to),
    });
  }

  /**
   * A hovered menu outlives the pointer briefly so the trip from the link to
   * the menu does not close it, and hands back to the link the caret sits in
   * rather than closing over it.
   */
  function scheduleHoverClose(): void {
    cancelHoverClose();
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      const menu = menus.get("link");
      if (!menu.open || menu.editing || menu.source !== "hover") return;
      if (menuHost.current?.contains(document.activeElement)) return;
      const view = session.view;
      const caretLink = view ? linkAtCursor(view.state) : null;
      if (view && caretLink) {
        show(view, caretLink, "caret");
      } else {
        menus.set("link", closedLinkMenu);
      }
    }, LINK_HOVER_CLOSE_MS);
  }

  function close(): void {
    cancelHoverClose();
    menus.set("link", closedLinkMenu);
  }

  function edit(): void {
    cancelHoverClose();
    menus.set("link", (previous) => ({ ...previous, editing: true }));
  }

  return {
    editorRange,
    hrefToOpen,
    open,
    openUnderCaret,
    openEditor,
    show,
    close,
    edit,
    cancelHoverClose,
    scheduleHoverClose,
  };
}
