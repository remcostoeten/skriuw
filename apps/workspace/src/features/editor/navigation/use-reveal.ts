import { TextSelection } from "prosemirror-state";
import { useCallback, useEffect } from "react";
import type { AnnotationController } from "../annotations/controller";
import { annotationAtCursor } from "../annotations/menu";
import {
  blockRangePositions,
  findAnchorLocation,
  findAnnotationLocation,
  findBlockLocation,
} from "../blocks/locations";
import { BOUNDED_BLOCK_LIMIT } from "../document/bounded";
import type { CachedNote } from "../document/cached-note";
import {
  type RangeRevealRequest,
  registerBlockReveal,
  registerThreadReveal,
  takePendingBlockReveal,
  takePendingRangeReveal,
  takePendingThreadReveal,
} from "../reveal-controller";
import type { EditorRuntime } from "../session/runtime";
import {
  type DocumentEdge,
  documentEdgeSelection,
  documentEdgeWindowStart,
} from "./document-edges";

/**
 * Caret moves requested from outside the text: task and search surfaces,
 * annotation stepping and document edges. Each shifts the bounded window
 * first when the target is not rendered.
 */
export function useEditorReveal(runtime: EditorRuntime, annotation: AnnotationController) {
  const { session, boundedWindow } = runtime;

  function revealRange(entry: CachedNote, request: RangeRevealRequest): void {
    const bounded = entry.bounded;
    if (bounded) {
      bounded.rememberSelection({ blockIndex: request.blockIndex, offset: 0 });
      bounded.revealBlock(request.blockIndex);
      boundedWindow.install(entry, true);
    }
    const current = session.view;
    if (!current) return;
    const range = blockRangePositions(
      current.state.doc,
      request.blockIndex - (bounded?.windowStart() ?? 0),
      request.from,
      request.to,
      request.text,
    );
    if (range) {
      current.dispatch(
        current.state.tr
          .setSelection(TextSelection.create(current.state.doc, range.from, range.to))
          .scrollIntoView(),
      );
    }
    current.focus();
  }

  /**
   * Serves a pending reveal from a task surface, which navigates by block
   * identity because the source line moves whenever the note above it changes.
   */
  const revealRequestedBlock = useCallback(() => {
    const view = session.view;
    const noteId = session.activeNoteId;
    const entry = session.activeEntry();
    if (!view || !entry) return;
    const range = takePendingRangeReveal(noteId);
    if (range) {
      revealRange(entry, range);
      return;
    }
    const document = entry.bounded?.fullDocument() ?? entry.state.doc;
    const blockId = takePendingBlockReveal(noteId);
    if (blockId === null) return;
    const location = findBlockLocation(document, blockId) ?? findAnchorLocation(document, blockId);
    if (!location) return;
    const bounded = entry.bounded;
    if (bounded) {
      bounded.rememberSelection({ blockIndex: location.blockIndex, offset: 0 });
      bounded.revealBlock(location.blockIndex);
      boundedWindow.install(entry, true);
      session.view?.dispatch(session.view.state.tr.scrollIntoView());
      return;
    }
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.near(view.state.doc.resolve(location.position)))
        .scrollIntoView(),
    );
    view.focus();
  }, [session]);

  useEffect(() => registerBlockReveal(revealRequestedBlock), [revealRequestedBlock]);

  /**
   * Moves the caret into a thread's anchor and opens it. Resolution runs
   * against the full document, so a thread anchored outside the current
   * bounded window shifts the window into view rather than silently failing.
   */
  const revealThread = useCallback(
    (threadId: string) => {
      const view = session.view;
      const entry = session.activeEntry();
      if (!view || !entry) return false;
      const document = entry.bounded?.fullDocument() ?? entry.state.doc;
      const location = findAnnotationLocation(document, threadId);
      if (!location) return false;
      const bounded = entry.bounded;
      if (bounded) {
        bounded.rememberSelection({ blockIndex: location.blockIndex, offset: 0 });
        bounded.revealBlock(location.blockIndex);
        boundedWindow.install(entry, true);
      }
      const current = session.view;
      if (!current) return false;
      const inWindow = findAnnotationLocation(current.state.doc, threadId);
      if (!inWindow) return false;
      current.dispatch(
        current.state.tr
          .setSelection(TextSelection.near(current.state.doc.resolve(inWindow.position)))
          .scrollIntoView(),
      );
      current.focus();
      annotation.open();
      return true;
    },
    [session, boundedWindow, annotation],
  );

  const revealRequestedThread = useCallback(() => {
    const threadId = takePendingThreadReveal(session.activeNoteId);
    if (threadId === null) return;
    revealThread(threadId);
  }, [session, revealThread]);

  useEffect(() => registerThreadReveal(revealRequestedThread), [revealRequestedThread]);

  /**
   * Walks anchors in document order from the caret. Ordering comes from the
   * full document so the sequence does not change with the bounded window.
   */
  const stepThroughAnnotations = useCallback(
    (direction: 1 | -1) => {
      const view = session.view;
      const entry = session.activeEntry();
      if (!view || !entry) return;
      const full = entry.bounded?.fullDocument() ?? entry.state.doc;
      const ordered: string[] = [];
      full.descendants((node) => {
        for (const mark of node.marks) {
          if (mark.type.name !== "annotation") continue;
          const threadId = String(mark.attrs.threadId ?? "");
          if (!ordered.includes(threadId)) ordered.push(threadId);
        }
        return true;
      });
      if (ordered.length === 0) return;
      const here = annotationAtCursor(view.state)?.threadId ?? "";
      const index = ordered.indexOf(here);
      const next =
        index === -1
          ? direction === 1
            ? 0
            : ordered.length - 1
          : (index + direction + ordered.length) % ordered.length;
      const target = ordered[next];
      if (target) revealThread(target);
    },
    [session, revealThread],
  );

  const jumpToDocumentEdge = useCallback(
    (edge: DocumentEdge) => {
      const view = session.view;
      if (!view || session.activeNoteId === null) return;
      const entry = session.activeEntry();
      const bounded = entry?.bounded;
      if (entry && bounded) {
        boundedWindow.move(
          entry,
          documentEdgeWindowStart(bounded.blockCount(), BOUNDED_BLOCK_LIMIT, edge),
        );
        bounded.rememberSelection(null);
      }
      view.dispatch(
        view.state.tr.setSelection(documentEdgeSelection(view.state.doc, edge)).scrollIntoView(),
      );
      view.focus();
    },
    [session, boundedWindow],
  );

  return { revealRequestedBlock, stepThroughAnnotations, jumpToDocumentEdge };
}
