import type { EditorState } from "prosemirror-state";
import type { EditorMenuStore } from "../menus/menu-store";
import { closedLinkMenu } from "../links/menu";
import { productSchema } from "../schema";
import type { EditorRuntime } from "../session/runtime";
import {
  type AnnotationRange,
  annotationAtCursor,
  annotationMenuAnchor,
  closedAnnotationMenu,
} from "./menu";
import {
  addAnnotationComment,
  createAnnotation,
  deleteAnnotation,
  deleteAnnotationComment,
  setAnnotationResolved,
  updateAnnotationComment,
} from "./threads";

const ANNOTATION_HOVER_CLOSE_MS = 160;

type Options = {
  menus: EditorMenuStore;
  closeBubbleMenu: () => void;
};

export type AnnotationController = ReturnType<typeof createAnnotationController>;

export function createAnnotationController(
  runtime: EditorRuntime,
  { menus, closeBubbleMenu }: Options,
) {
  const { session } = runtime;
  const { store } = session;
  let hoverTimer: number | null = null;

  /**
   * The range a comment would attach to: the selection, or the anchor under a
   * collapsed caret. Null when there is nothing to comment on, which lets the
   * binding fall through rather than opening an empty composer.
   */
  function editorRange(): { from: number; to: number; threadId: string } | null {
    const view = session.view;
    if (!view) return null;
    const { selection } = view.state;
    const anchored = selection.empty ? annotationAtCursor(view.state) : null;
    const from = anchored ? anchored.from : selection.from;
    const to = anchored ? anchored.to : selection.to;
    if (from === to) return null;
    return { from, to, threadId: anchored ? anchored.threadId : "" };
  }

  function cancelHoverClose(): void {
    if (hoverTimer === null) return;
    window.clearTimeout(hoverTimer);
    hoverTimer = null;
  }

  function showThread(
    range: AnnotationRange,
    source: "caret" | "hover" | "intent",
    focusComposer: boolean,
  ): void {
    const view = session.view;
    if (!view) return;
    const current = menus.get("annotation");
    if (
      current.open &&
      !current.composing &&
      current.threadId === range.threadId &&
      current.from === range.from &&
      current.to === range.to &&
      current.source === source &&
      current.focusComposer === focusComposer
    ) {
      return;
    }
    closeBubbleMenu();
    menus.set("link", closedLinkMenu);
    menus.set("annotation", {
      open: true,
      composing: false,
      focusComposer,
      source,
      threadId: range.threadId,
      from: range.from,
      to: range.to,
      ...annotationMenuAnchor(view, range.from, range.to),
    });
  }

  function followSelection(state: EditorState): void {
    const range = annotationAtCursor(state);
    if (range) {
      cancelHoverClose();
      showThread(range, "caret", false);
      return;
    }
    if (menus.get("annotation").source !== "hover") {
      menus.set("annotation", closedAnnotationMenu);
    }
  }

  function scheduleHoverClose(): void {
    cancelHoverClose();
    hoverTimer = window.setTimeout(() => {
      hoverTimer = null;
      const menu = menus.get("annotation");
      if (!menu.open || menu.source !== "hover") return;
      const view = session.view;
      const caretRange = view ? annotationAtCursor(view.state) : null;
      if (caretRange?.threadId === menu.threadId) {
        showThread(caretRange, "caret", false);
      } else {
        menus.set("annotation", closedAnnotationMenu);
      }
    }, ANNOTATION_HOVER_CLOSE_MS);
  }

  function interact(): void {
    cancelHoverClose();
    const current = menus.get("annotation");
    if (!current.open || current.source === "intent") return;
    menus.set("annotation", { ...current, focusComposer: false, source: "intent" });
  }

  function open(): void {
    const view = session.view;
    const range = editorRange();
    if (!view || !range) return;
    closeBubbleMenu();
    menus.set("link", closedLinkMenu);
    menus.set("annotation", {
      open: true,
      composing: range.threadId === "",
      focusComposer: true,
      source: "intent",
      threadId: range.threadId,
      from: range.from,
      to: range.to,
      ...annotationMenuAnchor(view, range.from, range.to),
    });
  }

  function close(): void {
    menus.set("annotation", closedAnnotationMenu);
  }

  /**
   * The mark and the thread are written together: the anchor is what makes the
   * thread reachable, so a document that saved without it would leave an
   * unreferenced thread behind.
   */
  function create(body: string): void {
    const view = session.view;
    const noteId = session.activeNoteId;
    const range = menus.get("annotation");
    const annotationMark = productSchema.marks.annotation;
    if (!view || !noteId || !annotationMark) return;
    const threadId = crypto.randomUUID();
    const at = Date.now();
    const anchorText = view.state.doc.textBetween(range.from, range.to);
    view.dispatch(view.state.tr.addMark(range.from, range.to, annotationMark.create({ threadId })));
    createAnnotation(store, {
      id: threadId,
      noteId,
      status: "open",
      anchorText,
      createdAt: at,
      resolvedAt: null,
      comments: [
        {
          id: crypto.randomUUID(),
          bodyMarkdown: body,
          authorId: null,
          createdAt: at,
          updatedAt: at,
        },
      ],
    });
  }

  /**
   * Deleting the thread strips its anchor too, otherwise the document keeps a
   * mark pointing at a thread that no longer exists.
   */
  function remove(): void {
    const view = session.view;
    const { threadId, from, to } = menus.get("annotation");
    const thread = store.getState().annotations.get(threadId);
    const annotationMark = productSchema.marks.annotation;
    if (!thread) return;
    if (view && annotationMark) {
      view.dispatch(view.state.tr.removeMark(from, to, annotationMark));
    }
    deleteAnnotation(store, thread);
  }

  function reply(body: string): void {
    addAnnotationComment(store, menus.get("annotation").threadId, body, Date.now());
  }

  function editComment(commentId: string, body: string): void {
    updateAnnotationComment(store, menus.get("annotation").threadId, commentId, body, Date.now());
  }

  function deleteComment(commentId: string): void {
    deleteAnnotationComment(store, menus.get("annotation").threadId, commentId);
  }

  function setResolved(resolved: boolean): void {
    setAnnotationResolved(store, menus.get("annotation").threadId, resolved, Date.now());
  }

  return {
    editorRange,
    cancelHoverClose,
    showThread,
    followSelection,
    scheduleHoverClose,
    interact,
    open,
    close,
    create,
    remove,
    reply,
    editComment,
    deleteComment,
    setResolved,
  };
}
