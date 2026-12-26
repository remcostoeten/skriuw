import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type {
  AnnotationComment,
  WorkspaceAnnotation,
} from "@skriuw/renderer-core/contracts/workspace";
import { CheckIcon, PencilIcon, Trash2Icon } from "@/shared/icons/static";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { rangeMenuAnchor, type MenuAnchor } from "../menus/anchor";
import { productSchema } from "../schema/product-schema";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

export type AnnotationMenuState = {
  open: boolean;
  composing: boolean;
  focusComposer: boolean;
  source: "caret" | "hover" | "intent";
  threadId: string;
  from: number;
  to: number;
  x: number;
  y: number;
  below: boolean;
};

export const closedAnnotationMenu: AnnotationMenuState = {
  open: false,
  composing: false,
  focusComposer: false,
  source: "caret",
  threadId: "",
  from: 0,
  to: 0,
  x: 0,
  y: 0,
  below: false,
};

/**
 * @name annotationMenuStateEqual
 * @description Compares every field of two annotation menu states, so an
 * update that would render the same menu can be dropped.
 *
 * @example
 * if (!annotationMenuStateEqual(current, next)) menus.set("annotation", next);
 */
export function annotationMenuStateEqual(
  left: AnnotationMenuState,
  right: AnnotationMenuState,
): boolean {
  return (
    left.open === right.open &&
    left.composing === right.composing &&
    left.focusComposer === right.focusComposer &&
    left.source === right.source &&
    left.threadId === right.threadId &&
    left.from === right.from &&
    left.to === right.to &&
    left.x === right.x &&
    left.y === right.y &&
    left.below === right.below
  );
}

const ANNOTATION_MENU_WIDTH = 320;

export type AnnotationRange = {
  threadId: string;
  from: number;
  to: number;
};

/**
 * Every anchored range in the document, keyed by thread. A thread can be
 * split across text nodes by other marks, so adjacent runs carrying the same
 * id are merged back into one range.
 */
export function annotationRanges(state: EditorState): AnnotationRange[] {
  return annotationRangesInDoc(state.doc);
}

/**
 * The same walk against a bare document, for callers that have no editor state
 * — the decoration plugin recomputes from `tr.doc` before a state exists.
 */
export function annotationRangesInDoc(doc: ProseMirrorNode): AnnotationRange[] {
  return annotationRangesWithin(doc, 0);
}

/**
 * @name annotationRangesWithin
 * @description The anchored ranges inside `parent`, in document positions,
 * where `start` is the document position of the parent's content. A run never
 * continues across a block boundary, so the ranges within one textblock are
 * exactly the document's ranges that fall inside it.
 *
 * @example
 * const ranges = annotationRangesWithin(textblock, pos + 1);
 */
export function annotationRangesWithin(parent: ProseMirrorNode, start: number): AnnotationRange[] {
  const annotation = productSchema.marks.annotation;
  if (!annotation) return [];
  /**
   * Threads are allowed to overlap, so a text node can carry several anchor
   * marks at once. `isInSet` would only ever surface the first, hiding every
   * thread nested inside another — each mark on the node has to be walked.
   */
  const runsByThread = new Map<string, AnnotationRange[]>();
  parent.descendants((node, offset) => {
    if (!node.isText) return true;
    const pos = start + offset;
    for (const mark of node.marks) {
      if (mark.type !== annotation) continue;
      const threadId = String(mark.attrs.threadId ?? "");
      const runs = runsByThread.get(threadId) ?? [];
      const last = runs[runs.length - 1];
      if (last && last.to === pos) {
        last.to = pos + node.nodeSize;
      } else {
        runs.push({ threadId, from: pos, to: pos + node.nodeSize });
      }
      runsByThread.set(threadId, runs);
    }
    return true;
  });
  return [...runsByThread.values()]
    .flat()
    .sort((left, right) => left.from - right.from || left.to - right.to);
}

/**
 * The innermost anchor containing a collapsed caret, or null.
 *
 * Every selection change consults this, so the walk is gated on the marks the
 * caret already carries: a strictly interior position always
 * carries its anchor's mark, and the edges where `inclusive: false` strips it
 * are the same edges {@link annotationAtPosition} rejects.
 */
export function annotationAtCursor(state: EditorState): AnnotationRange | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;
  const annotation = productSchema.marks.annotation;
  if (!annotation || !$from.marks().some((mark) => mark.type === annotation)) return null;
  return annotationAtPosition(state, $from.pos);
}

/**
 * Returns the innermost annotation containing a document position. Only the
 * textblock holding the position is walked, since no anchor crosses a block.
 */
export function annotationAtPosition(state: EditorState, position: number): AnnotationRange | null {
  const $pos = state.doc.resolve(position);
  const candidates = $pos.parent.isTextblock
    ? annotationRangesWithin($pos.parent, $pos.start())
    : annotationRanges(state);
  const containing = candidates.filter((range) => position > range.from && position < range.to);
  return containing.reduce<AnnotationRange | null>(
    (innermost, range) =>
      !innermost || range.to - range.from < innermost.to - innermost.from ? range : innermost,
    null,
  );
}

export function annotationMenuAnchor(view: EditorView, from: number, to: number): MenuAnchor {
  return rangeMenuAnchor(view, from, to, ANNOTATION_MENU_WIDTH);
}

function relativeTime(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return t("editor.justNow");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("editor.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("editor.hoursAgo", { count: hours });
  return t("editor.daysAgo", { count: Math.round(hours / 24) });
}

type Props = {
  state: AnnotationMenuState;
  thread: WorkspaceAnnotation | null;
  containerRef: RefObject<HTMLDivElement | null>;
  getView: () => EditorView | null;
  onCreate: (body: string) => void;
  onReply: (body: string) => void;
  onEditComment: (commentId: string, body: string) => void;
  onDeleteComment: (commentId: string) => void;
  onResolve: () => void;
  onReopen: () => void;
  onDelete: () => void;
  onClose: () => void;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onInteract: () => void;
};

export function AnnotationMenu({
  state,
  thread,
  containerRef,
  getView,
  onCreate,
  onReply,
  onEditComment,
  onDeleteComment,
  onResolve,
  onReopen,
  onDelete,
  onClose,
  onHoverStart,
  onHoverEnd,
  onInteract,
}: Props) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!state.open) return;
    setDraft("");
    setEditingId(null);
  }, [state.open, state.composing, state.threadId]);

  useEffect(() => {
    if (state.open && state.focusComposer) inputRef.current?.focus();
  }, [state.focusComposer, state.open, state.threadId]);

  useEffect(() => {
    if (editingId) editInputRef.current?.focus();
  }, [editingId]);

  if (!state.open) return null;

  function closeAndFocus(): void {
    onClose();
    getView()?.focus();
  }

  function submitDraft(): void {
    const body = draft.trim();
    if (!body) return;
    if (state.composing) onCreate(body);
    else onReply(body);
    setDraft("");
    if (state.composing) closeAndFocus();
  }

  function submitEdit(): void {
    const body = editDraft.trim();
    if (!body || !editingId) return;
    onEditComment(editingId, body);
    setEditingId(null);
  }

  const now = Date.now();
  const resolved = thread?.status === "resolved";

  return (
    <div
      ref={containerRef}
      className="annotation-menu"
      id={state.threadId ? `skriuw-annotation-${state.threadId}` : undefined}
      role={state.source === "intent" ? "dialog" : "region"}
      aria-label={thread ? t("editor.commentThread") : t("editor.newComment")}
      data-below={state.below ? "true" : undefined}
      style={{ left: state.x, top: state.y }}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      onFocusCapture={onInteract}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeAndFocus();
        }
      }}
    >
      {thread && state.source !== "intent" ? (
        <p className="sr-only" role="status">
          {t("editor.threadAvailable")}
        </p>
      ) : null}
      {thread ? (
        <div className="annotation-menu-thread">
          <p className="annotation-menu-anchor">“{thread.anchorText}”</p>
          {thread.comments.length === 0 ? (
            <p className="annotation-menu-empty">{t("editor.allCommentsDeleted")}</p>
          ) : (
            <ul className="annotation-menu-comments">
              {thread.comments.map((comment: AnnotationComment) => (
                <li key={comment.id} className="annotation-menu-comment">
                  {editingId === comment.id ? (
                    <div className="annotation-menu-edit">
                      <textarea
                        ref={editInputRef}
                        className="annotation-menu-input"
                        aria-label={t("editor.editComment")}
                        value={editDraft}
                        rows={2}
                        onChange={(event) => setEditDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            submitEdit();
                          }
                        }}
                      />
                      <Tooltip label={t("editor.saveComment")}>
                        <button
                          type="button"
                          aria-label={t("editor.saveComment")}
                          onClick={() => {
                            submitEdit();
                          }}
                        >
                          <CheckIcon size={13} />
                        </button>
                      </Tooltip>
                    </div>
                  ) : (
                    <>
                      <p className="annotation-menu-body">{comment.bodyMarkdown}</p>
                      <div className="annotation-menu-meta">
                        <span>{relativeTime(comment.createdAt, now)}</span>
                        <Tooltip label={t("editor.editComment")}>
                          <button
                            type="button"
                            aria-label={t("editor.editComment")}
                            onClick={() => {
                              setEditingId(comment.id);
                              setEditDraft(comment.bodyMarkdown);
                            }}
                          >
                            <PencilIcon size={12} />
                          </button>
                        </Tooltip>
                        <Tooltip label={t("editor.deleteComment")}>
                          <button
                            type="button"
                            className="annotation-menu-destructive"
                            aria-label={t("editor.deleteComment")}
                            onClick={() => {
                              onDeleteComment(comment.id);
                            }}
                          >
                            <Trash2Icon size={12} />
                          </button>
                        </Tooltip>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="annotation-menu-actions">
            <button
              type="button"
              onClick={() => {
                if (resolved) onReopen();
                else onResolve();
              }}
            >
              {resolved ? t("editor.reopen") : t("editor.resolve")}
            </button>
            <button
              type="button"
              className="annotation-menu-destructive"
              onClick={() => {
                onDelete();
                closeAndFocus();
              }}
            >
              {t("editor.deleteThread")}
            </button>
          </div>
        </div>
      ) : null}
      <div className="annotation-menu-composer">
        <textarea
          ref={inputRef}
          className="annotation-menu-input"
          rows={2}
          placeholder={state.composing ? t("editor.addAComment") : t("editor.reply")}
          aria-label={state.composing ? t("editor.newComment") : t("editor.replyToThread")}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submitDraft();
            }
          }}
        />
        <button
          type="button"
          className="annotation-menu-submit"
          title={state.composing ? t("editor.addComment") : t("editor.reply")}
          aria-label={state.composing ? t("editor.addComment") : t("editor.reply")}
          disabled={!draft.trim()}
          onClick={() => {
            submitDraft();
          }}
        >
          <CheckIcon size={13} />
        </button>
      </div>
    </div>
  );
}
