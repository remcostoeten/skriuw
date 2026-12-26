import type { Node as ProseMirrorNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";
import { topLevelTextPosition } from "../document/bounded";
import type { CachedNote } from "../document/cached-note";
import { parseJumpToLineInput } from "../raw-markdown/model";
import type { EditorRuntime } from "../session/runtime";
import {
  createDisplayRowLayoutCache,
  displayRowAt,
  displayRowPosition,
  viewDisplayRowLayout,
} from "./display-rows";
import { documentLineAt, documentLineTarget } from "./document-lines";
import {
  DISPLAY_ROWS_TARGET,
  type JumpTarget,
  boundedJumpTarget,
  readSelection,
} from "./jump-target";

export function useJumpToLine(runtime: EditorRuntime) {
  const { session, boundedWindow } = runtime;
  const inputRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<JumpTarget | null>(null);
  const layoutCache = useRef(createDisplayRowLayoutCache());
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [lineCount, setLineCount] = useState(1);
  const [caretLine, setCaretLine] = useState(1);
  const openRef = useRef(open);
  openRef.current = open;
  const fieldId = useId();

  /**
   * The Markdown the raw editor shows for this note, when the document still
   * matches what that Markdown was saved with. Line numbers then agree across
   * both editors even for notes typed in raw mode, whose stored text may lay
   * lists out more tightly than the serializer does.
   */
  function storedMarkdownFor(
    entry: CachedNote | null,
    document: ProseMirrorNode,
  ): string | undefined {
    const noteId = session.activeNoteId;
    if (!entry || noteId === null) return undefined;
    const record = session.store.getState().documents.get(noteId);
    if (!record || record.documentJson !== entry.seenJson || !document.eq(entry.baseDoc))
      return undefined;
    return record.markdown;
  }

  /**
   * Moves the caret to the row or line `input` names; false when the input
   * names none. Rows are re-measured against the document the view holds now,
   * since the panel may have opened over an older one.
   */
  function moveTo(view: EditorView, target: JumpTarget, input: string): boolean {
    if (target.kind === "display-rows") {
      const layout = viewDisplayRowLayout(view, layoutCache.current);
      const row = parseJumpToLineInput(input, layout.total);
      if (row === null) return false;
      const position = displayRowPosition(layout, row);
      view.dispatch(
        view.state.tr
          .setSelection(TextSelection.near(view.state.doc.resolve(position)))
          .scrollIntoView(),
      );
      return true;
    }
    const line = parseJumpToLineInput(input, target.index.lineCount);
    if (line === null) return false;
    const { blockIndex, offset } = documentLineTarget(target.document, target.index, line);
    const entry = session.activeEntry();
    const bounded = entry?.bounded;
    if (entry && bounded) {
      bounded.rememberSelection({ blockIndex, offset });
      bounded.revealBlock(blockIndex);
      boundedWindow.install(entry, true);
      const revealed = session.view;
      if (revealed) revealed.dispatch(revealed.state.tr.scrollIntoView());
      return true;
    }
    const position = topLevelTextPosition(view.state.doc, blockIndex, offset);
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, position)).scrollIntoView(),
    );
    return true;
  }

  const dismiss = useCallback(() => {
    setOpen(false);
  }, []);

  const close = useCallback(() => {
    dismiss();
    session.view?.focus();
  }, [dismiss, session]);

  const toggle = useCallback(() => {
    if (openRef.current) {
      close();
      return;
    }
    const view = session.view;
    if (!view) return;
    session.search?.resetSearch();
    const entry = session.activeEntry();
    const boundedTarget = boundedJumpTarget(entry ?? null, storedMarkdownFor);
    if (entry?.bounded && boundedTarget) {
      targetRef.current = boundedTarget;
      setLineCount(boundedTarget.index.lineCount);
      setCaretLine(
        documentLineAt(boundedTarget.index, readSelection(view.state, entry.bounded.windowStart())),
      );
    } else {
      const layout = viewDisplayRowLayout(view, layoutCache.current);
      targetRef.current = DISPLAY_ROWS_TARGET;
      setLineCount(layout.total);
      setCaretLine(displayRowAt(layout, view.state.selection.head));
    }
    setOpen(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [close, session]);

  const commit = useCallback(() => {
    const target = targetRef.current;
    const view = session.view;
    if (!target || !view) return;
    if (!moveTo(view, target, value)) return;
    setOpen(false);
    view.focus();
  }, [value, session]);

  /** `:N` and `NG` from Vim mode: the panel's jump without the panel. */
  function jumpToLine(line: number): void {
    const view = session.view;
    const entry = session.activeEntry();
    if (!view || !entry) return;
    const target = boundedJumpTarget(entry, storedMarkdownFor) ?? DISPLAY_ROWS_TARGET;
    if (moveTo(view, target, String(line))) view.focus();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  return {
    open,
    value,
    setValue,
    lineCount,
    caretLine,
    inputRef,
    fieldId,
    dismiss,
    close,
    toggle,
    jumpToLine,
    handleKeyDown,
    blur: dismiss,
  };
}
