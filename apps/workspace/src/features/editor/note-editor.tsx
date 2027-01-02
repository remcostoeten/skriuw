import {
  type EditorBoundHandlersFor,
  useEditorBoundShortcuts,
} from "@/commands/editor-bound-shortcuts";
import { useShortcutHints } from "@/commands/hints";
import { DrawingOverlay } from "@/features/drawing/overlay";
import { closeAnnotateMode } from "@/features/editor/annotate-mode";
import { STARTER_TITLE } from "@/features/notes/title";
import { cssStringLiteral } from "@/features/settings/apply-settings";
import { projectSettings, usesVimMode } from "@/features/settings/settings-model";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type NoteAnnotationDecorationInputs,
  resolvedThreadIdsForNote,
  setNoteAnnotationDecorations,
} from "./annotations/decorations";
import type { AnnotationMenuState } from "./annotations/menu";
import { insertBlockAfter } from "./blocks/commands";
import { createDragHandle } from "./blocks/drag-handle";
import {
  codeBlockAtSelection,
  formatCodeBlockAtSelection,
  openCodeBlockLanguageMenu,
  toggleMermaidSource,
} from "./code-blocks/nodeview";
import {
  createCachedNote,
  createEditorState,
  emptyDocument,
  fullDocumentText,
  selectStarterTitle,
} from "./document/cached-note";
import { captureViewport } from "./document/window-growth";
import { drawingDocumentFor } from "./drawing-integration";
import { copyBlockReference } from "./embeds/copy";
import { providedAssistant } from "./extensions";
import { refreshFocusDim } from "./focus/dim";
import { refreshLineNumbers } from "./line-numbers/gutter";
import { defaultLinkTarget } from "./links/open";
import { insertInlineMath, insertMathBlock } from "./math/commands";
import { ImageContextMenu, useImageMenu } from "./media/image-context-menu";
import { LibraryInsert } from "./media/library-insert";
import { BlockContextMenu, useBlockMenu } from "./menus/block-context-menu";
import { ConnectedAnnotationMenu, ConnectedBubbleMenu, ConnectedLinkMenu } from "./menus/connected";
import { createEditorMenus } from "./menus/editor-menus";
import { useEditorMenuValue } from "./menus/menu-store";
import { SlashMenuPopup } from "./menus/slash-menu-popup";
import { useSlashMenu } from "./menus/use-slash-menu";
import { readSelection } from "./navigation/jump-target";
import { useJumpToLine } from "./navigation/use-jump-to-line";
import { useEditorReveal } from "./navigation/use-reveal";
import { UtilityOverlay } from "./navigation/utility-overlay";
import { SaveFailureBanner } from "./persistence/save-failure-banner";
import { toggleCheckItemAtSelection } from "./schema";
import { isReadableDocument } from "./schema/stored-document";
import { createSearchTarget } from "./search/bounded-target";
import { useEditorSearch } from "./search/use-search";
import { reportBackgroundSaveFailure } from "./session/note-saving";
import { createEditorRuntime } from "./session/runtime";
import type { NoteEditorShortcutId } from "./shortcuts/bound-ids";
import { UnreadableNote } from "./unreadable-note";
import { setVimEnabled } from "./vim/plugin";
import { mountEditorView } from "./view/mount-editor";
import { useT } from "@/shared/i18n/use-t";
import { placeholderText } from "./placeholder-text";

function selectAnnotations(state: RendererState) {
  return state.annotations;
}

type Props = {
  store: RendererStore;
  /**
   * Binds this editor instance to a pane-specific note. Defaults to the
   * store's active note, which is the primary pane's active tab (ADR-0021).
   */
  selectNoteId?: (state: RendererState) => string | null;
  focusOnOpen?: boolean;
};

function selectNoAssistant(): boolean {
  return false;
}

function selectStoreActiveNote(state: RendererState): string | null {
  return state.activeNoteId;
}

const LINK_MENU_SHORTCUT_IDS = ["openLink"] as const;
const BUBBLE_MENU_SHORTCUT_IDS = ["commentOnSelection"] as const;

function selectSettingsDocument(state: RendererState) {
  return state.settings;
}

function activeThreadOf(menu: AnnotationMenuState): string {
  return menu.open ? menu.threadId : "";
}

export function NoteEditor({
  store,
  selectNoteId = selectStoreActiveNote,
  focusOnOpen = true,
}: Props) {
  const t = useT();
  const hostRef = useRef<HTMLDivElement>(null);
  const [shortcutHost, setShortcutHost] = useState<HTMLDivElement | null>(null);
  const [utilityOverlayHost, setUtilityOverlayHost] = useState<HTMLDivElement | null>(null);
  // An inline ref callback gets a fresh identity every render, so React 19
  // detaches (null) and reattaches it on each commit; the setState inside
  // then alternates null/node and loops the commit phase forever. The ref
  // must stay identity-stable.
  const attachShortcutHost = useCallback((node: HTMLDivElement | null) => {
    hostRef.current = node;
    setShortcutHost(node);
  }, []);
  const beforeSpacerRef = useRef<HTMLDivElement>(null);
  const afterSpacerRef = useRef<HTMLDivElement>(null);
  const accessibleDocumentRef = useRef<HTMLTextAreaElement>(null);
  const bubbleMenuHostRef = useRef<HTMLDivElement>(null);
  const linkMenuHostRef = useRef<HTMLDivElement>(null);
  const annotationMenuHostRef = useRef<HTMLDivElement>(null);
  const [failedSaveNoteIds, setFailedSaveNoteIds] = useState<ReadonlySet<string>>(new Set());
  const [runtime] = useState(() =>
    createEditorRuntime({
      store,
      surface: {
        before: beforeSpacerRef,
        after: afterSpacerRef,
        accessible: accessibleDocumentRef,
      },
      onSaveFailures: setFailedSaveNoteIds,
    }),
  );
  const { session, boundedWindow, saving, adoptRecord } = runtime;
  const [editorMenus] = useState(() =>
    createEditorMenus(runtime, {
      bubble: bubbleMenuHostRef,
      link: linkMenuHostRef,
      annotation: annotationMenuHostRef,
    }),
  );
  const menus = editorMenus.store;
  const getView = useCallback(() => session.view, [session]);
  const getNoteId = useCallback(() => session.activeNoteId, [session]);
  const assistant = providedAssistant();
  const assistantEnabled = useRendererSelector(
    store,
    assistant?.selectEnabled ?? selectNoAssistant,
  );
  const slash = useSlashMenu(runtime, assistant);
  const blockMenu = useBlockMenu();
  const imageMenu = useImageMenu(session);
  const annotations = useRendererSelector(store, selectAnnotations);
  const boundNoteId = useRendererSelector(store, selectNoteId);
  const selectUnreadable = useMemo(
    () => (state: RendererState) => {
      const noteId = selectNoteId(state);
      const record = noteId === null ? undefined : state.documents.get(noteId);
      return record !== undefined && !isReadableDocument(record.documentJson);
    },
    [selectNoteId],
  );
  const unreadable = useRendererSelector(store, selectUnreadable);
  const activeNoteId = unreadable ? null : boundNoteId;
  const selectAnnotating = useMemo(
    () => (state: RendererState) => {
      const noteId = selectNoteId(state);
      return noteId !== null && state.annotatingNoteId === noteId;
    },
    [selectNoteId],
  );
  const annotating = useRendererSelector(store, selectAnnotating);
  const activeAnnotationThreadId = useEditorMenuValue(menus, "annotation", activeThreadOf);
  /**
   * Anchor appearance is derived here rather than inside the plugin so the walk
   * runs on store and popover changes only. An editor keystroke re-paints
   * through the plugin's own transaction path and never reaches React.
   */
  const annotationDecorationInputs = useMemo<NoteAnnotationDecorationInputs>(
    () => ({
      noteId: activeNoteId,
      activeThreadId: activeAnnotationThreadId,
      resolvedThreadIds: resolvedThreadIdsForNote(annotations, activeNoteId),
    }),
    [annotations, activeNoteId, activeAnnotationThreadId],
  );
  session.annotationInputs = annotationDecorationInputs;
  useEffect(() => {
    const view = session.view;
    if (view) setNoteAnnotationDecorations(view, session.activeNoteId, annotationDecorationInputs);
  }, [annotationDecorationInputs, session]);
  const settingsDocument = useRendererSelector(store, selectSettingsDocument);
  const editorSettings = projectSettings(settingsDocument);
  const blockDragHandle = editorSettings.blockDragHandle;
  const linkHints = useShortcutHints(store, LINK_MENU_SHORTCUT_IDS);
  const bubbleHints = useShortcutHints(store, BUBBLE_MENU_SHORTCUT_IDS);

  const jump = useJumpToLine(runtime);
  const getSearchTarget = useMemo(() => createSearchTarget(runtime), [runtime]);
  const search = useEditorSearch(store, getSearchTarget, {
    onBeforeOpen: jump.dismiss,
    enabled: activeNoteId !== null,
  });
  session.search = search;

  const { revealRequestedBlock, stepThroughAnnotations, jumpToDocumentEdge } = useEditorReveal(
    runtime,
    editorMenus.annotation,
  );
  runtime.jumps.jumpToLine = jump.jumpToLine;
  runtime.jumps.documentEdge = jumpToDocumentEdge;

  const vimEnabled = usesVimMode(settingsDocument);
  useEffect(() => {
    const view = session.view;
    if (view) setVimEnabled(view, vimEnabled);
  }, [vimEnabled, session]);
  const focusDimParagraphs = editorSettings.focusDimParagraphs;
  const focusDimSeenRef = useRef(focusDimParagraphs);
  useEffect(() => {
    const view = session.view;
    if (focusDimSeenRef.current === focusDimParagraphs || !view) return;
    focusDimSeenRef.current = focusDimParagraphs;
    refreshFocusDim(view);
  }, [focusDimParagraphs, session]);
  const editorLineNumbers = editorSettings.editorLineNumbers;
  useEffect(() => {
    const view = session.view;
    if (view) refreshLineNumbers(view);
  }, [editorLineNumbers, editorSettings.editorFont, editorSettings.editorLineHeight, session]);
  const toggleJumpToLine = jump.toggle;
  const editorShortcuts = useMemo<EditorBoundHandlersFor<NoteEditorShortcutId>>(
    () => ({
      goToDocumentStart: () => jumpToDocumentEdge("start"),
      goToDocumentEnd: () => jumpToDocumentEdge("end"),
      insertLink: {
        run: () => editorMenus.link.openEditor(),
        claims: () => editorMenus.link.editorRange() !== null,
      },
      openLink: {
        run: () => editorMenus.link.openUnderCaret(),
        claims: () => editorMenus.link.hrefToOpen() !== null,
      },
      commentOnSelection: {
        run: () => editorMenus.annotation.open(),
        claims: () => editorMenus.annotation.editorRange() !== null,
      },
      nextAnnotation: () => stepThroughAnnotations(1),
      previousAnnotation: () => stepThroughAnnotations(-1),
      toggleChecklistItem: () => {
        const view = session.view;
        if (view) toggleCheckItemAtSelection(view.state, view.dispatch);
      },
      jumpToLine: toggleJumpToLine,
      toggleDiagramSource: () => {
        const view = session.view;
        if (view) toggleMermaidSource(view.state, view.dispatch, view);
      },
      changeCodeBlockLanguage: {
        run: () => {
          const view = session.view;
          if (view) openCodeBlockLanguageMenu(view);
        },
        claims: () => {
          const view = session.view;
          return view !== null && codeBlockAtSelection(view.state) !== null;
        },
      },
      formatCodeBlock: {
        run: () => {
          const view = session.view;
          if (view) formatCodeBlockAtSelection(view);
        },
        claims: () => {
          const view = session.view;
          return view !== null && codeBlockAtSelection(view.state) !== null;
        },
      },
      insertInlineMath: () => {
        const view = session.view;
        if (view) insertInlineMath(view.state, view.dispatch, view);
      },
      insertMathBlock: () => {
        const view = session.view;
        if (view) insertMathBlock(view.state, view.dispatch, view);
      },
    }),
    [jumpToDocumentEdge, toggleJumpToLine, stepThroughAnnotations, editorMenus, session],
  );
  useEditorBoundShortcuts(store, shortcutHost, editorShortcuts);
  const overlayShortcuts = useMemo<EditorBoundHandlersFor<"jumpToLine">>(
    () => ({ jumpToLine: toggleJumpToLine }),
    [toggleJumpToLine],
  );
  useEditorBoundShortcuts(store, utilityOverlayHost, overlayShortcuts);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    return mountEditorView({
      host,
      runtime,
      menus: editorMenus,
      slash: slash.controller,
      image: imageMenu.actions,
      openBlockMenu: blockMenu.open,
    });
  }, []);

  // The gutter owns its own effect so switching the setting attaches or removes
  // it against the live view; remounting the editor to pick the change up would
  // discard the cached note states and the selection.
  useEffect(() => {
    const view = session.view;
    if (!view || !blockDragHandle) return;
    const dragHandle = createDragHandle(view, {
      scrollHost: session.scrollHost,
      onInsert: (position) => {
        insertBlockAfter(position)(view.state, view.dispatch);
        view.dispatch(view.state.tr.insertText("/"));
        view.focus();
      },
      onMenu: (target) => blockMenu.open(target.pos, target.x, target.y),
    });
    session.dragHandle = dragHandle;
    return () => {
      session.dragHandle = null;
      dragHandle.destroy();
    };
  }, [blockDragHandle, session, blockMenu.open]);

  useEffect(() => {
    const view = session.view;
    if (!view) return;
    session.search?.resetSearch();
    jump.dismiss();
    boundedWindow.growth.cancel();
    if (activeNoteId === null) {
      void saving.flushPendingSave().catch(reportBackgroundSaveFailure);
    } else {
      saving.deferPendingSave();
    }
    const previous = session.activeEntry();
    const scrollHost = session.scrollHost;
    if (session.cancelScrollSettle() && previous?.bounded && scrollHost) {
      previous.bounded.rememberViewport(
        captureViewport(view, scrollHost, previous.bounded.windowStart()),
      );
    }
    editorMenus.cancelCaretMenus();
    if (runtime.cancelSearchRefresh() && previous) previous.searchState = null;
    if (previous?.bounded && view.hasFocus()) {
      previous.bounded.rememberSelection(readSelection(view.state, previous.bounded.windowStart()));
    }
    if (previous && scrollHost) previous.scrollTop = session.scrollTop;
    session.activeNoteId = activeNoteId;
    slash.controller.close();
    editorMenus.bubble.close();
    editorMenus.link.close();
    editorMenus.annotation.close();
    session.dragHandle?.hide();
    if (activeNoteId === null) {
      view.updateState(createEditorState(emptyDocument(), session.plugins));
      boundedWindow.syncSurface({
        state: view.state,
        revision: 0,
        baseDoc: view.state.doc,
        seenJson: null,
        bounded: null,
        searchState: null,
        scrollTop: 0,
        wholeSelected: false,
        derivedTitle: STARTER_TITLE,
      });
      return;
    }
    const record = store.getState().documents.get(activeNoteId);
    if (!record) {
      view.updateState(createEditorState(emptyDocument(), session.plugins));
      return;
    }
    let entry = session.cache.get(activeNoteId);
    if (entry) {
      adoptRecord(activeNoteId, record);
      entry = session.cache.get(activeNoteId);
    }
    if (!entry) {
      entry = createCachedNote(
        record,
        session.preparedDocuments.documentFor(record),
        session.plugins,
        session.viewportHeight,
      );
      session.cache.set(activeNoteId, entry);
      session.pruneWorkingSet();
    }
    if (entry.bounded) {
      boundedWindow.present(entry, entry.bounded);
    } else {
      view.updateState(entry.state);
      boundedWindow.paintIncomingAnnotations(view, entry);
      boundedWindow.syncSurface(entry);
      selectStarterTitle(view, entry);
      boundedWindow.restoreScrollTop(entry.scrollTop);
    }
    if (focusOnOpen) view.focus();
    revealRequestedBlock();
  }, [activeNoteId, focusOnOpen, revealRequestedBlock, store]);

  useEffect(
    () =>
      store.subscribe(
        (state) => state.nodes,
        () => saving.discardRemoved(store.getState().nodes),
      ),
    [store, saving],
  );

  useEffect(
    () =>
      store.subscribe(
        (state) => state.documents,
        () => {
          const documents = store.getState().documents;
          for (const noteId of session.cache.keys()) {
            const record = documents.get(noteId);
            if (record) adoptRecord(noteId, record);
          }
        },
      ),
    [store, session, adoptRecord],
  );

  const editorPane = shortcutHost?.closest<HTMLElement>(".editor-pane") ?? null;
  const utilityMode = jump.open ? "jump" : search.searchOpen ? "search" : null;

  return (
    <div className="editor-host">
      {failedSaveNoteIds.size > 0 && (
        <SaveFailureBanner
          message={t("editor.saveFailed", { count: failedSaveNoteIds.size })}
          onRetry={() => saving.retry(failedSaveNoteIds)}
          getSurface={() => session.view?.dom ?? null}
        />
      )}
      {editorPane && activeNoteId !== null
        ? createPortal(
            <DrawingOverlay
              key={activeNoteId}
              store={store}
              noteId={activeNoteId}
              active={annotating}
              getDocument={() => drawingDocumentFor(session.view)}
              onDone={() => closeAnnotateMode(store)}
            />,
            editorPane,
          )
        : null}
      {activeNoteId !== null && utilityMode && editorPane
        ? createPortal(
            <UtilityOverlay
              mode={utilityMode}
              attachHost={setUtilityOverlayHost}
              jump={jump}
              search={search}
            />,
            editorPane,
          )
        : null}
      <div ref={beforeSpacerRef} className="bounded-editor-spacer" aria-hidden="true" />
      <div
        ref={attachShortcutHost}
        className="prosemirror-host"
        data-editor-font={editorSettings.editorFont}
        data-editor-line-height={editorSettings.editorLineHeight}
        data-vim-cursor-style={editorSettings.vimCursorStyle}
        data-vim-cursor-blink={editorSettings.vimCursorBlink ? "true" : "false"}
        data-focus-dim={focusDimParagraphs ? "true" : "false"}
        data-line-numbers={editorLineNumbers ? "true" : "false"}
        style={
          {
            display: unreadable ? "none" : undefined,
            "--editor-placeholder": cssStringLiteral(
              placeholderText(editorSettings.editorPlaceholder),
            ),
          } as CSSProperties
        }
      />
      <div ref={afterSpacerRef} className="bounded-editor-spacer" aria-hidden="true" />
      <textarea
        ref={accessibleDocumentRef}
        id="bounded-editor-full-document"
        className="bounded-editor-accessible-document"
        aria-label={t("editor.fullNoteText")}
        readOnly
        onFocus={() => {
          const document = session.activeEntry()?.bounded?.fullDocument();
          if (document && accessibleDocumentRef.current) {
            accessibleDocumentRef.current.value = fullDocumentText(document);
          }
        }}
        onBlur={() => {
          if (accessibleDocumentRef.current) accessibleDocumentRef.current.value = "";
        }}
      />
      {boundNoteId === null && <div className="editor-empty">{t("editor.selectNote")}</div>}
      {unreadable && boundNoteId !== null && <UnreadableNote store={store} noteId={boundNoteId} />}
      {assistant && (
        <assistant.Host
          store={store}
          enabled={assistantEnabled}
          selectNoteId={selectNoteId}
          getView={getView}
          getNoteId={getNoteId}
          getNoteTarget={runtime.noteTarget}
        />
      )}
      <ConnectedBubbleMenu
        menus={menus}
        getView={getView}
        onLink={editorMenus.link.openEditor}
        onComment={editorMenus.annotation.open}
        onAskAi={assistant && assistantEnabled ? assistant.ask : null}
        commentShortcut={bubbleHints.commentOnSelection}
        onDismiss={editorMenus.bubble.close}
        onCancel={() => {
          const view = session.view;
          if (view) editorMenus.bubble.cancel(view);
        }}
        containerRef={bubbleMenuHostRef}
      />
      <ConnectedAnnotationMenu
        menus={menus}
        annotations={annotations}
        containerRef={annotationMenuHostRef}
        getView={getView}
        onCreate={editorMenus.annotation.create}
        onReply={editorMenus.annotation.reply}
        onEditComment={editorMenus.annotation.editComment}
        onDeleteComment={editorMenus.annotation.deleteComment}
        onResolve={() => editorMenus.annotation.setResolved(true)}
        onReopen={() => editorMenus.annotation.setResolved(false)}
        onDelete={editorMenus.annotation.remove}
        onClose={editorMenus.annotation.close}
        onHoverStart={editorMenus.annotation.cancelHoverClose}
        onHoverEnd={editorMenus.annotation.scheduleHoverClose}
        onInteract={editorMenus.annotation.interact}
      />
      <ConnectedLinkMenu
        menus={menus}
        getView={getView}
        defaultTarget={defaultLinkTarget(settingsDocument)}
        openShortcut={linkHints.openLink}
        onOpen={editorMenus.link.open}
        onClose={editorMenus.link.close}
        onEdit={editorMenus.link.edit}
        onHoverStart={editorMenus.link.cancelHoverClose}
        onHoverEnd={editorMenus.link.scheduleHoverClose}
        containerRef={linkMenuHostRef}
      />
      <SlashMenuPopup
        menu={slash.menu}
        controller={slash.controller}
        attachSelected={slash.attachSelected}
        getView={getView}
      />
      <BlockContextMenu
        menu={blockMenu}
        getView={getView}
        onCopyReference={(position) => {
          const view = session.view;
          const noteId = session.activeNoteId;
          if (view && noteId !== null) copyBlockReference(store, view, noteId, position);
        }}
      />
      <ImageContextMenu menu={imageMenu} session={session} />
      {slash.mediaKind !== null && (
        <LibraryInsert session={session} kind={slash.mediaKind} onClose={slash.closeMediaLibrary} />
      )}
    </div>
  );
}
