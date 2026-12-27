import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
  placeholder,
} from "@codemirror/view";
import { commitOperations } from "@/store/commit";
import { setEditorMode } from "@/features/editor/editor-mode";
import { registerPendingWork } from "@/store/pending-work";
import {
  usesTypewriterScrolling,
  usesVimMode,
  vimCursorBlinks,
  vimCursorStyle,
} from "@/features/settings/settings-model";
import type { VimCursorStyle } from "@/features/settings/settings-model";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type {
  DocumentRecord,
  RendererState,
  RendererStore,
} from "@skriuw/renderer-core/store/types";
import type { DocumentEdge } from "./navigation/document-edges";
import { JumpToLinePanel } from "./navigation/jump-to-line-panel";
import { sourceTypewriterScrolling } from "./raw-markdown/typewriter-scroll";
import { useEditorBoundShortcuts } from "@/commands/editor-bound-shortcuts";
import type { EditorBoundHandlersFor } from "@/commands/editor-bound-shortcuts";
import type {
  RawMarkdownEdgeShortcutId,
  RawMarkdownSurfaceShortcutId,
} from "./shortcuts/bound-ids";
import { noteImageIds } from "./media/image-actions";
import {
  countRawMarkdownWords,
  parseJumpToLineInput,
  rawMarkdownCursorStatus,
  rawMarkdownCursorStatusEqual,
  rawMarkdownSelectionStatus,
  rawMarkdownLineCount,
} from "./raw-markdown/model";
import { reconcileRawMarkdown, type RawMarkdownState } from "./raw-markdown/reconciliation";
import { rawMarkdownSyntax } from "./raw-markdown/syntax";
import {
  bindRawMarkdownVimHandlers,
  observeRawMarkdownVimFeedback,
  observeRawMarkdownVimMode,
  rawMarkdownVim,
  type RawMarkdownVimMode,
} from "./raw-markdown/vim";
import {
  jumpToRawMarkdownRow,
  rawMarkdownRowLayout,
  rawMarkdownRowNumbers,
  rawMarkdownRowStatus,
  type RawMarkdownRowStatus,
} from "./raw-markdown/rows";
import { countWords, parseProductMarkdownWithImages } from "./schema";
import { SaveFailureBanner } from "./persistence/save-failure-banner";
import { SaveSequencer } from "./persistence/save-sequencer";
import { toastActionIsAvailable } from "@/shared/ui/toast";
import { isReadableDocument } from "./schema/stored-document";
import { keepUnsavedDraft } from "./document/unsaved-drafts";
import { t as translate } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { placeholderText } from "./placeholder-text";

const SAVE_DEBOUNCE_MS = 500;
const WORD_COUNT_DEBOUNCE_MS = 250;
const MARKDOWN_SCOPES = ["markdown"];

type Props = {
  store: RendererStore;
  selectNoteId: (state: RendererState) => string | null;
};

function selectShowLineNumbers(state: RendererState): boolean {
  return state.settings.showLineNumbers === true;
}

function selectVimMode(state: RendererState): boolean {
  return usesVimMode(state.settings);
}

function selectVimCursorStyle(state: RendererState): VimCursorStyle {
  return vimCursorStyle(state.settings);
}

function selectVimCursorBlink(state: RendererState): boolean {
  return vimCursorBlinks(state.settings);
}

function selectEditorPlaceholder(state: RendererState): string {
  return state.settings.editorPlaceholder;
}

/** Marks document replacements driven by the store, which must never schedule a save. */
const externalChange = Annotation.define<boolean>();

function lineNumbersExtension(enabled: boolean): Extension {
  return enabled ? rawMarkdownRowNumbers() : [];
}

function vimExtension(enabled: boolean): Extension {
  return enabled ? rawMarkdownVim() : [];
}

function replaceDocument(view: EditorView, text: string, resetCursor: boolean): void {
  const current = view.state.doc.toString();
  if (current === text && !resetCursor) return;
  view.dispatch({
    changes: current === text ? undefined : { from: 0, to: current.length, insert: text },
    selection: resetCursor ? { anchor: 0 } : undefined,
    scrollIntoView: resetCursor,
    annotations: externalChange.of(true),
  });
  if (resetCursor) view.scrollDOM.scrollTo(0, 0);
}

export function RawMarkdownEditor({ store, selectNoteId }: Props) {
  const t = useT();
  const activeNoteId = useRendererSelector(store, selectNoteId);
  const showLineNumbers = useRendererSelector(store, selectShowLineNumbers);
  const vimEnabled = useRendererSelector(store, selectVimMode);
  const vimCursor = useRendererSelector(store, selectVimCursorStyle);
  const vimCursorBlink = useRendererSelector(store, selectVimCursorBlink);
  const editorPlaceholder = useRendererSelector(store, selectEditorPlaceholder);
  const shownPlaceholder = placeholderText(editorPlaceholder);
  const selectRecord = useMemo(
    () =>
      (state: RendererState): DocumentRecord | undefined => {
        const noteId = selectNoteId(state);
        return noteId ? state.documents.get(noteId) : undefined;
      },
    [selectNoteId],
  );
  const record = useRendererSelector(store, selectRecord);
  const [initialSource] = useState<RawMarkdownState>(() => ({
    noteId: activeNoteId,
    text: record?.markdown ?? "",
    dirty: false,
  }));
  const sourceRef = useRef(initialSource);
  const textStaleRef = useRef(false);
  const [countedText, setCountedText] = useState(initialSource.text);
  const deferredText = useDeferredValue(countedText);
  const wordCountTimerRef = useRef<number | null>(null);
  const statusFrameRef = useRef<number | null>(null);
  const statusPendingRef = useRef({ cursor: false, rows: false });
  const saveTimerRef = useRef<number | null>(null);
  const savingNoteIdsRef = useRef(new Set<string>());
  const draftsByNoteIdRef = useRef(new Map<string, string>());
  const [failedSaveNoteIds, setFailedSaveNoteIds] = useState<ReadonlySet<string>>(new Set());
  const saveSequencerRef = useRef<SaveSequencer | null>(null);
  if (saveSequencerRef.current === null) {
    saveSequencerRef.current = new SaveSequencer((failures) => {
      setFailedSaveNoteIds(new Set(failures.map(({ noteId }) => noteId)));
    });
  }
  const viewRef = useRef<EditorView | null>(null);
  const lineNumbersCompartmentRef = useRef(new Compartment());
  const vimCompartmentRef = useRef(new Compartment());
  const placeholderCompartmentRef = useRef(new Compartment());
  const [editorHost, setEditorHost] = useState<HTMLDivElement | null>(null);
  const [contentHost, setContentHost] = useState<HTMLElement | null>(null);
  const [surfaceHost, setSurfaceHost] = useState<HTMLDivElement | null>(null);
  const jumpInputRef = useRef<HTMLInputElement>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState("");
  const jumpOpenRef = useRef(jumpOpen);
  jumpOpenRef.current = jumpOpen;
  const jumpFieldId = useId();
  const [cursorStatus, setCursorStatus] = useState(() =>
    rawMarkdownCursorStatus(initialSource.text, 0, 0),
  );
  const [lineCount, setLineCount] = useState(() => rawMarkdownLineCount(initialSource.text));
  const [vimMode, setVimMode] = useState<RawMarkdownVimMode | null>(null);
  const [vimFeedback, setVimFeedback] = useState<string | null>(null);
  const [rowStatus, setRowStatus] = useState<RawMarkdownRowStatus | null>(null);
  const wordCount = useMemo(() => countRawMarkdownWords(deferredText), [deferredText]);
  const rowCount = rowStatus?.rowCount ?? lineCount;
  const cursorRow = rowStatus?.row ?? cursorStatus.line;

  function currentSource(): RawMarkdownState {
    const view = viewRef.current;
    if (textStaleRef.current && view !== null) {
      textStaleRef.current = false;
      sourceRef.current = { ...sourceRef.current, text: view.state.doc.toString() };
    }
    return sourceRef.current;
  }

  function persistMarkdown(noteId: string, markdown: string): Promise<void> {
    const current = store.getState().documents.get(noteId);
    if (!current) {
      return Promise.resolve();
    }
    if (!isReadableDocument(current.documentJson)) {
      keepUnsavedDraft(store, noteId, markdown);
      return Promise.resolve();
    }
    const document = parseProductMarkdownWithImages(
      markdown,
      noteImageIds(store.getState(), noteId),
      current.documentJson,
    );
    savingNoteIdsRef.current.add(noteId);
    return commitOperations(store, [
      {
        type: "save_document",
        noteId,
        documentJson: document.toJSON(),
        markdown,
        wordCount: countWords(document),
        expectedRevision: current.revision,
        at: Date.now(),
      },
    ])
      .then(() => {
        const pending = sourceRef.current;
        if (pending.noteId !== noteId || !pending.dirty) return;
        const latest = currentSource();
        if (latest.text === markdown) {
          sourceRef.current = { ...latest, dirty: false };
        }
      })
      .finally(() => {
        savingNoteIdsRef.current.delete(noteId);
      });
  }

  function saveNow(noteId: string, markdown: string): Promise<void> {
    draftsByNoteIdRef.current.set(noteId, markdown);
    return saveSequencerRef
      .current!.enqueue(noteId, () => persistMarkdown(noteId, markdown))
      .then(() => {
        if (draftsByNoteIdRef.current.get(noteId) === markdown) {
          draftsByNoteIdRef.current.delete(noteId);
        }
      });
  }

  function reportBackgroundSaveFailure(error: unknown): void {
    console.error("save rejected", error);
  }

  async function flushPendingSave(noteId: string | null): Promise<void> {
    if (saveTimerRef.current !== null && noteId !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      await saveNow(noteId, currentSource().text).catch(() => undefined);
    }
    await saveSequencerRef.current!.flush();
  }

  useEffect(() => {
    const unregister = registerPendingWork(() => flushPendingSave(sourceRef.current.noteId));
    return () => {
      cancelWordCount();
      // The final save must stay registered until it settles so that a
      // flushPendingWork() issued right after unmount (restore, window close)
      // still waits for it instead of reading a pre-save revision.
      const finalSave = flushPendingSave(sourceRef.current.noteId).catch(
        reportBackgroundSaveFailure,
      );
      void finalSave.finally(unregister);
    };
  }, []);

  useEffect(
    () =>
      store.subscribe(
        (state) => state.nodes,
        () => {
          const available = store.getState().nodes;
          const sequencer = saveSequencerRef.current!;
          for (const noteId of draftsByNoteIdRef.current.keys()) {
            if (available.has(noteId)) continue;
            draftsByNoteIdRef.current.delete(noteId);
            sequencer.discard(noteId);
          }
        },
      ),
    [store],
  );

  function cancelWordCount(): void {
    if (wordCountTimerRef.current !== null) {
      window.clearTimeout(wordCountTimerRef.current);
      wordCountTimerRef.current = null;
    }
  }

  function handleChange(): void {
    textStaleRef.current = true;
    const current = sourceRef.current;
    if (!current.dirty) {
      sourceRef.current = { ...current, dirty: true };
    }
    cancelWordCount();
    wordCountTimerRef.current = window.setTimeout(() => {
      wordCountTimerRef.current = null;
      setCountedText(currentSource().text);
    }, WORD_COUNT_DEBOUNCE_MS);
    const noteId = current.noteId;
    if (noteId === null) {
      return;
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveNow(noteId, currentSource().text).catch(reportBackgroundSaveFailure);
    }, SAVE_DEBOUNCE_MS);
  }

  function flushStatus(): void {
    statusFrameRef.current = null;
    const pending = statusPendingRef.current;
    statusPendingRef.current = { cursor: false, rows: false };
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    if (pending.cursor) {
      const { doc, selection } = view.state;
      const { from, to } = selection.main;
      const line = doc.lineAt(from);
      const status = rawMarkdownSelectionStatus(
        line.number,
        from - line.from + 1,
        doc.sliceString(from, to),
      );
      setCursorStatus((previous) =>
        rawMarkdownCursorStatusEqual(previous, status) ? previous : status,
      );
      setLineCount(doc.lines);
    }
    if (pending.rows) {
      const rows = rawMarkdownRowStatus(view);
      setRowStatus((previous) =>
        previous?.row === rows.row && previous.rowCount === rows.rowCount ? previous : rows,
      );
    }
  }

  const handleChangeRef = useRef(handleChange);
  handleChangeRef.current = handleChange;
  const flushStatusRef = useRef(flushStatus);
  flushStatusRef.current = flushStatus;

  useEffect(() => {
    if (editorHost === null) {
      return;
    }
    const view = new EditorView({
      parent: editorHost,
      state: EditorState.create({
        doc: sourceRef.current.text,
        extensions: [
          vimCompartmentRef.current.of(vimExtension(usesVimMode(store.getState().settings))),
          rawMarkdownRowLayout(),
          lineNumbersCompartmentRef.current.of(
            lineNumbersExtension(store.getState().settings.showLineNumbers === true),
          ),
          placeholderCompartmentRef.current.of(
            placeholder(placeholderText(store.getState().settings.editorPlaceholder)),
          ),
          sourceTypewriterScrolling(
            () => usesTypewriterScrolling(store.getState().settings),
            (transaction) => transaction.annotation(externalChange) === true,
          ),
          history(),
          drawSelection(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            spellcheck: "false",
            "aria-label": translate("editor.rawMarkdownSource"),
          }),
          rawMarkdownSyntax(),
          keymap.of([
            {
              key: "Mod-Shift-z",
              run: () => toastActionIsAvailable(),
            },
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            const external = update.transactions.some(
              (transaction) => transaction.annotation(externalChange) === true,
            );
            if (update.docChanged && !external) {
              handleChangeRef.current();
            }
            const pending = statusPendingRef.current;
            if (update.docChanged || update.selectionSet) {
              pending.cursor = true;
            }
            if (
              update.transactions.length > 0 ||
              update.geometryChanged ||
              update.viewportChanged
            ) {
              pending.rows = true;
            }
            if ((pending.cursor || pending.rows) && statusFrameRef.current === null) {
              statusFrameRef.current = requestAnimationFrame(() => flushStatusRef.current());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    setContentHost(view.contentDOM);
    return () => {
      setContentHost(null);
      currentSource();
      if (statusFrameRef.current !== null) {
        cancelAnimationFrame(statusFrameRef.current);
        statusFrameRef.current = null;
      }
      viewRef.current = null;
      view.destroy();
    };
  }, [editorHost, store]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: lineNumbersCompartmentRef.current.reconfigure(lineNumbersExtension(showLineNumbers)),
    });
  }, [showLineNumbers, contentHost]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: placeholderCompartmentRef.current.reconfigure(placeholder(shownPlaceholder)),
    });
  }, [shownPlaceholder, contentHost]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: vimCompartmentRef.current.reconfigure(vimExtension(vimEnabled)),
    });
    if (!vimEnabled) {
      setVimMode(null);
      setVimFeedback(null);
      return;
    }
    const unbind = bindRawMarkdownVimHandlers(view, {
      write: () => {
        const noteId = sourceRef.current.noteId;
        if (noteId === null) return;
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void saveNow(noteId, currentSource().text).catch(reportBackgroundSaveFailure);
      },
      quit: () => {
        const noteId = sourceRef.current.noteId;
        if (noteId === null) return;
        setEditorMode(store, noteId, "rendered");
      },
    });
    const unobserve = observeRawMarkdownVimMode(view, setVimMode);
    const unobserveFeedback = observeRawMarkdownVimFeedback(view, setVimFeedback);
    return () => {
      unobserveFeedback();
      unobserve();
      unbind();
    };
  }, [vimEnabled, contentHost, store]);

  useEffect(() => {
    const previous = currentSource();
    const noteChanged = previous.noteId !== activeNoteId;
    if (noteChanged) {
      void flushPendingSave(previous.noteId).catch(reportBackgroundSaveFailure);
    }
    const next =
      !noteChanged &&
      previous.dirty &&
      previous.noteId !== null &&
      savingNoteIdsRef.current.has(previous.noteId)
        ? previous
        : reconcileRawMarkdown(previous, activeNoteId, record?.markdown ?? "");
    if (next !== previous) {
      sourceRef.current = next;
    }
    cancelWordCount();
    setCountedText(next.text);
    const view = viewRef.current;
    if (view) {
      replaceDocument(view, next.text, noteChanged);
    }
    if (noteChanged) {
      setCursorStatus(rawMarkdownCursorStatus(next.text, 0, 0));
      setRowStatus(null);
      setLineCount(rawMarkdownLineCount(next.text));
    }
  }, [activeNoteId, record?.markdown, record?.revision, contentHost]);

  const jumpToDocumentEdge = useCallback((edge: DocumentEdge) => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    const offset = edge === "start" ? 0 : view.state.doc.length;
    view.focus();
    view.dispatch({
      selection: { anchor: offset },
      effects: EditorView.scrollIntoView(offset, { y: edge === "start" ? "start" : "end" }),
    });
  }, []);

  const closeJumpToLine = useCallback(() => {
    setJumpOpen(false);
    viewRef.current?.focus();
  }, []);

  const toggleJumpToLine = useCallback(() => {
    if (jumpOpenRef.current) {
      closeJumpToLine();
      return;
    }
    setJumpOpen(true);
    requestAnimationFrame(() => {
      jumpInputRef.current?.focus();
      jumpInputRef.current?.select();
    });
  }, [closeJumpToLine]);

  const commitJumpToLine = useCallback(() => {
    const view = viewRef.current;
    if (view === null) {
      return;
    }
    const row = parseJumpToLineInput(jumpValue, rawMarkdownRowStatus(view).rowCount);
    if (row === null) {
      return;
    }
    setJumpOpen(false);
    view.focus();
    jumpToRawMarkdownRow(view, row);
  }, [jumpValue]);

  const edgeShortcuts = useMemo<EditorBoundHandlersFor<RawMarkdownEdgeShortcutId>>(
    () => ({
      goToDocumentStart: () => jumpToDocumentEdge("start"),
      goToDocumentEnd: () => jumpToDocumentEdge("end"),
    }),
    [jumpToDocumentEdge],
  );
  const surfaceShortcuts = useMemo<EditorBoundHandlersFor<RawMarkdownSurfaceShortcutId>>(
    () => ({ jumpToLine: toggleJumpToLine }),
    [toggleJumpToLine],
  );
  useEditorBoundShortcuts(store, contentHost, edgeShortcuts);
  useEditorBoundShortcuts(store, surfaceHost, surfaceShortcuts, MARKDOWN_SCOPES);

  function handleJumpKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      commitJumpToLine();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeJumpToLine();
    }
  }

  const selectionSummary =
    cursorStatus.selectedCharacters > 0
      ? `${t("editor.words", { count: cursorStatus.selectedWords })} · ${t("editor.charactersSelected", { count: cursorStatus.selectedCharacters })}`
      : t("editor.cursorPosition", { line: cursorRow, column: cursorStatus.column });
  const editorPane = surfaceHost?.closest<HTMLElement>(".editor-pane") ?? null;

  return (
    <div ref={setSurfaceHost}>
      {failedSaveNoteIds.size > 0 && (
        <SaveFailureBanner
          message={t("editor.markdownSaveFailed", { count: failedSaveNoteIds.size })}
          onRetry={() => {
            const retries = [...failedSaveNoteIds].flatMap((noteId) => {
              const draft = draftsByNoteIdRef.current.get(noteId);
              return draft === undefined ? [] : [saveNow(noteId, draft)];
            });
            void Promise.all(retries).catch(reportBackgroundSaveFailure);
          }}
          getSurface={() => viewRef.current?.contentDOM ?? null}
        />
      )}
      {jumpOpen && editorPane
        ? createPortal(
            <div className="absolute right-3 top-3 z-40 rounded-lg border border-border bg-popover p-1.5 pl-2.5 text-[13px] text-foreground shadow-[0_12px_28px_-12px_hsl(var(--scrim)/0.32)]">
              <JumpToLinePanel
                fieldId={jumpFieldId}
                inputRef={jumpInputRef}
                value={jumpValue}
                onValueChange={setJumpValue}
                onKeyDown={handleJumpKeyDown}
                onBlur={() => setJumpOpen(false)}
                onClose={closeJumpToLine}
                lineCount={rowCount}
                placeholder={String(cursorRow)}
              />
            </div>,
            editorPane,
          )
        : null}
      <div
        className="raw-markdown-root"
        data-line-numbers={showLineNumbers ? "true" : "false"}
        data-vim-mode={vimMode ?? "off"}
        data-vim-cursor-style={vimCursor}
        data-vim-cursor-blink={vimCursorBlink ? "true" : "false"}
        style={{ "--raw-markdown-digits": Math.max(2, String(rowCount).length) } as CSSProperties}
      >
        <div ref={setEditorHost} className="raw-markdown-surface" />
        <div
          className="raw-markdown-status"
          aria-label={`${t("editor.words", { count: wordCount })}, ${selectionSummary}`}
        >
          <span>{t("editor.words", { count: wordCount })}</span>
          <span className="raw-markdown-status-end">
            {vimFeedback ? (
              <span role="status" aria-live="polite">
                {vimFeedback}
              </span>
            ) : null}
            {vimMode ? (
              <span className="vim-mode-badge" data-mode={vimMode}>
                {vimMode}
              </span>
            ) : null}
            <span>{selectionSummary}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
