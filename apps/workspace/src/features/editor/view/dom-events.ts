import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { annotationRanges, closedAnnotationMenu } from "../annotations/menu";
import { fullDocumentHtml, fullDocumentText } from "../document/cached-note";
import { captureViewport } from "../document/window-growth";
import { closedLinkMenu, linkAtPos } from "../links/menu";
import type { EditorMenus } from "../menus/editor-menus";
import { VIRTUAL_BLOCK_HEIGHT, WINDOW_SHIFT } from "../session/bounded-window";
import type { EditorRuntime } from "../session/runtime";

type Options = {
  runtime: EditorRuntime;
  menus: EditorMenus;
  view: EditorView;
  openTableMenu: (view: EditorView, position: number, x: number, y: number) => boolean;
};

/** Attaches the scroll, pointer, focus and composition listeners one view needs. */
export function attachEditorEvents({ runtime, menus, view, openTableMenu }: Options): () => void {
  const { session, boundedWindow, adoptRecord } = runtime;
  const { store } = session;
  const scrollHost = session.scrollHost;
  let scrollFrame: number | null = null;

  function settleScroll(): void {
    menus.bubble.close();
    menus.store.set("link", (previous) =>
      previous.open && !previous.editing ? closedLinkMenu : previous,
    );
    session.dragHandle?.hide();
    const entry = session.activeEntry();
    if (!entry?.bounded || !scrollHost) return;
    if (session.dragHandle?.isDragging() === true) return;
    entry.scrollTop = scrollHost.scrollTop;
    entry.bounded.rememberViewport(captureViewport(view, scrollHost, entry.bounded.windowStart()));
    const target = Math.floor(scrollHost.scrollTop / VIRTUAL_BLOCK_HEIGHT) - WINDOW_SHIFT;
    if (Math.abs(target - entry.bounded.targetStart()) >= WINDOW_SHIFT) {
      boundedWindow.move(entry, target);
    }
  }

  function handleScroll(): void {
    if (scrollHost) session.scrollTop = scrollHost.scrollTop;
    if (scrollFrame !== null) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = null;
      settleScroll();
    });
  }

  function handleCompositionStart(): void {
    session.composing = true;
  }

  function handleCompositionEnd(): void {
    session.composing = false;
    const pending = session.pendingWindowStart;
    session.pendingWindowStart = null;
    const entry = session.activeEntry();
    if (entry && pending !== null) boundedWindow.move(entry, pending);
    const pendingRemote = session.pendingRemoteNoteId;
    session.pendingRemoteNoteId = null;
    const record = pendingRemote ? store.getState().documents.get(pendingRemote) : undefined;
    if (pendingRemote && record) adoptRecord(pendingRemote, record);
  }

  function handleAnnotationMouseOver(event: MouseEvent): void {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLElement>("mark[data-skriuw-annotation]");
    if (!anchor || !view.dom.contains(anchor)) return;
    const threadId = anchor.dataset.skriuwAnnotation ?? "";
    if (!threadId || !store.getState().annotations.has(threadId)) return;
    const range = annotationRanges(view.state).find((candidate) => candidate.threadId === threadId);
    if (!range) return;
    menus.annotation.cancelHoverClose();
    menus.annotation.showThread(range, "hover", false);
  }

  function handleAnnotationMouseOut(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLElement>("mark[data-skriuw-annotation]");
    if (!anchor || !view.dom.contains(anchor)) return;
    const next = event.relatedTarget;
    if (next instanceof Node && anchor.contains(next)) return;
    if (next instanceof Node && menus.hosts.annotation.current?.contains(next)) return;
    menus.annotation.scheduleHoverClose();
  }

  function handleLinkMouseOver(event: MouseEvent): void {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLElement>("a[href]");
    if (!anchor || !view.dom.contains(anchor)) return;
    if (menus.store.get("link").editing || menus.store.get("annotation").open) return;
    const range = linkAtPos(view.state, view.posAtDOM(anchor, 0));
    if (!range) return;
    menus.link.cancelHoverClose();
    const menu = menus.store.get("link");
    if (menu.open && menu.from === range.from && menu.to === range.to) return;
    menus.link.show(view, range, "hover");
  }

  function handleLinkMouseOut(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLElement>("a[href]");
    if (!anchor || !view.dom.contains(anchor)) return;
    const next = event.relatedTarget;
    if (next instanceof Node && anchor.contains(next)) return;
    if (next instanceof Node && menus.hosts.link.current?.contains(next)) return;
    menus.link.scheduleHoverClose();
  }

  function handleBlur(event: FocusEvent): void {
    menus.cancelCaretMenus();
    const next = event.relatedTarget;
    const intoBubbleMenu = next instanceof HTMLElement && next.closest(".bubble-menu") !== null;
    if (!intoBubbleMenu) menus.bubble.close();
    if (!(next instanceof HTMLElement) || !next.closest(".link-menu")) {
      menus.store.set("link", closedLinkMenu);
    }
    const intoAnnotationMenu =
      next instanceof HTMLElement && next.closest(".annotation-menu") !== null;
    if (!intoAnnotationMenu && menus.store.get("annotation").source !== "hover") {
      menus.store.set("annotation", closedAnnotationMenu);
    }
  }

  function handleCopy(event: ClipboardEvent): void {
    const entry = session.activeEntry();
    const bounded = entry?.bounded;
    if (!entry?.wholeSelected || !bounded || !event.clipboardData) return;
    const document = bounded.fullDocument();
    event.preventDefault();
    event.clipboardData.setData("text/plain", fullDocumentText(document));
    event.clipboardData.setData("text/html", fullDocumentHtml(document));
  }

  function handleContextMenu(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.closest("table")) return;
    const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (!found) return;
    event.preventDefault();
    view.dispatch(
      view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(found.pos))),
    );
    openTableMenu(view, found.pos, event.clientX, event.clientY);
  }

  scrollHost?.addEventListener("scroll", handleScroll, { passive: true });
  if (scrollHost) session.viewportHeight = scrollHost.clientHeight;
  const viewportObserver = new ResizeObserver(([entry]) => {
    if (entry) session.viewportHeight = entry.contentRect.height;
  });
  if (scrollHost) viewportObserver.observe(scrollHost);
  view.dom.addEventListener("compositionstart", handleCompositionStart);
  view.dom.addEventListener("compositionend", handleCompositionEnd);
  view.dom.addEventListener("mouseover", handleAnnotationMouseOver);
  view.dom.addEventListener("mouseout", handleAnnotationMouseOut);
  view.dom.addEventListener("mouseover", handleLinkMouseOver);
  view.dom.addEventListener("mouseout", handleLinkMouseOut);
  view.dom.addEventListener("blur", handleBlur);
  view.dom.addEventListener("copy", handleCopy);
  view.dom.addEventListener("contextmenu", handleContextMenu);

  function cancelScrollSettle(): boolean {
    if (scrollFrame === null) return false;
    window.cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
    return true;
  }
  session.cancelScrollSettle = cancelScrollSettle;

  return () => {
    cancelScrollSettle();
    viewportObserver.disconnect();
    scrollHost?.removeEventListener("scroll", handleScroll);
    view.dom.removeEventListener("compositionstart", handleCompositionStart);
    view.dom.removeEventListener("compositionend", handleCompositionEnd);
    view.dom.removeEventListener("mouseover", handleAnnotationMouseOver);
    view.dom.removeEventListener("mouseout", handleAnnotationMouseOut);
    view.dom.removeEventListener("mouseover", handleLinkMouseOver);
    view.dom.removeEventListener("mouseout", handleLinkMouseOut);
    view.dom.removeEventListener("blur", handleBlur);
    view.dom.removeEventListener("copy", handleCopy);
    view.dom.removeEventListener("contextmenu", handleContextMenu);
  };
}
