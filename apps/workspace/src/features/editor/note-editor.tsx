import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentProps, CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DOMSerializer, type Node as ProseMirrorNode } from "prosemirror-model";
import {
  AllSelection,
  EditorState,
  NodeSelection,
  TextSelection,
  type Command,
  type Plugin,
  type Transaction,
} from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  codeBlockAtSelection,
  createCodeBlockNodeView,
  formatCodeBlockAtSelection,
  openCodeBlockLanguageMenu,
  toggleMermaidSource,
} from "./code-blocks/nodeview";
import { insertInlineMath, insertMathBlock } from "./math/commands";
import { createMathBlockNodeView, createMathInlineNodeView } from "./math/nodeview";
import { workspaceMathRendering } from "./math/workspace-render";
import { createDiagramNodeView } from "./diagrams/nodeview";
import { insertExcalidrawScene } from "./excalidraw/insert";
import { excalidrawSceneFiles, pickExcalidrawFile, readExcalidrawImport } from "./excalidraw/files";
import { createExcalidrawNodeView, openExcalidrawNode } from "./excalidraw/nodeview";
import {
  activateProvidedNode,
  providedAssistant,
  providedImageDialogs,
  providedNodeViews,
  providedPlugins,
  type ImageDialog,
} from "./extensions";
import { createImageNodeViews, type ImageTouchActions } from "./media/image-nodeview";
import {
  collectImageFiles,
  collectVideoFiles,
  insertImages,
  insertLibraryMedia,
  insertVideos,
  persistMediaFile,
  pickImageFiles,
  pickVideoFiles,
} from "./media/image-input";
import { noteImageIds, readImageAlt, renameImageNode } from "./media/image-actions";
import { pasteMarkdown } from "./markdown/paste";
import { deriveTitle } from "./note-title";
import { STARTER_TITLE } from "@/features/notes/title";
import { registerPendingWork } from "@/store/pending-work";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { defaultLinkTarget, openLinkAt, type LinkTarget } from "./links/open";
import { useShortcutHints } from "@/commands/hints";
import type { MediaBlobPayload } from "@/platform/ports/media";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  InfoIcon,
  PencilIcon,
  Trash2Icon,
  ZoomInIcon,
} from "@/shared/icons/static";
import { commitOperations, isRevisionConflict } from "@/store/commit";
import { cssStringLiteral } from "@/features/settings/apply-settings";
import {
  dimsFocusParagraphs,
  projectSettings,
  usesTypewriterScrolling,
  showsEditorLineNumbers,
  usesVimMode,
} from "@/features/settings/settings-model";
import { opensNotesInTabs } from "@skriuw/renderer-core/settings/open-notes-in-tabs";
import { closeTab } from "@/features/workspace-layout/panes";
import { noop } from "@skriuw/shared/helpers/noop";
import { showToast, toastActionIsAvailable } from "@/shared/ui/toast";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import {
  addAnnotationComment,
  createAnnotation,
  deleteAnnotation,
  deleteAnnotationComment,
  setAnnotationResolved,
  updateAnnotationComment,
} from "./annotations/threads";
import type {
  DocumentRecord,
  RendererState,
  RendererStore,
} from "@skriuw/renderer-core/store/types";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import {
  BOUNDED_BLOCK_LIMIT,
  createBoundedDocument,
  shouldUseBoundedEditor,
  topLevelBlockAtPosition,
  topLevelTextPosition,
  type BoundedDocument,
} from "./document/bounded";
import { captureViewport, createWindowGrowth, restoreViewport } from "./document/window-growth";
import {
  countWords,
  createProductPlugins,
  linkPastedText,
  productSchema,
  serializeProductMarkdown,
  slashMenuState,
  toggleCheckItemAtSelection,
  type SlashTrigger,
} from "./schema";
import {
  createSearchPlugin,
  followSearchDocument,
  getSearchState,
  searchPluginKey,
  setSearch,
  type EditorSearchTarget,
} from "./search/plugin";
import {
  applySlashCommand,
  filterSlashItems,
  insertMedia,
  type SlashAction,
  type SlashCommand,
} from "./menus/slash-commands";
import { MediaLibraryPicker } from "./media/library-picker";
import type { LibraryMediaKind } from "./media/library-picker";
import { createMediaNodeView } from "./media/nodeview";
import {
  deleteBlock,
  duplicateBlock,
  insertBlockAfter,
  moveBlock,
  topLevelBlockAt,
} from "./blocks/commands";
import {
  firstTableCellTextPosition,
  isTableCommandAvailable,
  tableCommands,
  type TableCommand,
} from "./blocks/table-commands";
import {
  createDragHandle,
  type BlockMenuTarget,
  type DragHandleController,
} from "./blocks/drag-handle";
import { BubbleMenu, closedBubbleMenu, computeBubbleMenu } from "./menus/bubble";
import {
  createEditorMenuStore,
  useEditorMenu,
  useEditorMenuValue,
  type EditorMenuStore,
} from "./menus/menu-store";
import { DrawingOverlay } from "@/features/drawing/overlay";
import { closeAnnotateMode } from "@/features/editor/annotate-mode";
import {
  AnnotationMenu,
  annotationAtCursor,
  annotationRanges,
  annotationMenuAnchor,
  closedAnnotationMenu,
  type AnnotationMenuState,
  type AnnotationRange,
} from "./annotations/menu";
import {
  closedLinkMenu,
  LinkMenu,
  linkAtCursor,
  linkAtPos,
  linkInRange,
  linkMenuAnchor,
  type LinkMenuSource,
} from "./links/menu";
import {
  documentEdgeSelection,
  documentEdgeWindowStart,
  type DocumentEdge,
} from "./navigation/document-edges";
import { SearchWidget } from "./search/widget";
import { JumpToLinePanel } from "./navigation/jump-to-line-panel";
import {
  buildDocumentLineIndex,
  documentLineAt,
  documentLineTarget,
  type DocumentLineIndex,
} from "./navigation/document-lines";
import {
  createDisplayRowLayoutCache,
  displayRowAt,
  displayRowPosition,
  viewDisplayRowLayout,
} from "./navigation/display-rows";
import { parseJumpToLineInput } from "./raw-markdown/model";
import { drawingDocumentFor } from "./drawing-integration";
import { useEditorBoundShortcuts } from "@/commands/editor-bound-shortcuts";
import type { EditorBoundHandlersFor } from "@/commands/editor-bound-shortcuts";
import type { NoteEditorShortcutId } from "./shortcuts/bound-ids";
import { useEditorSearch } from "./search/use-search";
import { documentSaveOperations } from "./tasks/linking";
import { withFreshPastedTaskIdentities } from "./tasks/paste";
import {
  resolvedThreadIdsForNote,
  setNoteAnnotationDecorations,
  type NoteAnnotationDecorationInputs,
} from "./annotations/decorations";
import { blockRangePositions, findAnnotationLocation, findBlockLocation } from "./blocks/locations";
import {
  registerBlockReveal,
  registerThreadReveal,
  takePendingBlockReveal,
  takePendingRangeReveal,
  takePendingThreadReveal,
  type RangeRevealRequest,
} from "./reveal-controller";
import { SaveFailureBanner } from "./persistence/save-failure-banner";
import { SaveSequencer } from "./persistence/save-sequencer";
import { EDITOR_WORKING_SET_LIMIT, EditorWorkingSet } from "./document/working-set";
import { preparedEditorDocuments } from "./document/prepared";
import { boundedNoteTarget, type NoteTarget } from "./note-target";
import { REMOTE_APPLY_META, buildRemoteTr, mergeDocuments } from "./document/remote-merge";
import { saveWithConflictRetry } from "./persistence/save-retry";
import { createTypewriterPlugin } from "./focus/typewriter-scroll";
import { createFocusDimPlugin, refreshFocusDim } from "./focus/dim";
import { createLineNumbersPlugin, refreshLineNumbers } from "./line-numbers/gutter";
import { linesBefore } from "./line-numbers/model";
import {
  carryVimState,
  createVimPlugin,
  isVimVisual,
  setVimEnabled,
  type VimHost,
} from "./vim/plugin";

function selectAnnotations(state: RendererState) {
  return state.annotations;
}

const SAVE_DEBOUNCE_MS = 500;
/** Animation frames stop in a hidden window, so a deferred save also has a plain timeout. */
const AFTER_PAINT_FALLBACK_MS = 100;
const BOUNDED_SEARCH_REFRESH_MS = 150;
/**
 * A save that loses the revision race merges against the winner and tries
 * again; after this many losses the sequencer records the failure so the user
 * gets the retry banner instead of a silent loop.
 */
const SAVE_CONFLICT_RETRIES = 3;
const ANNOTATION_HOVER_CLOSE_MS = 160;
const LINK_HOVER_CLOSE_MS = 200;
const VIRTUAL_BLOCK_HEIGHT = 32;
const WINDOW_SHIFT = Math.floor(BOUNDED_BLOCK_LIMIT / 2);
const EASE_IN_OUT = [0.77, 0, 0.175, 1] as [number, number, number, number];
const EASE_OUT = [0.23, 1, 0.32, 1] as [number, number, number, number];
const UTILITY_SEARCH_WIDTH = 380;
const UTILITY_JUMP_WIDTH = 196;
const UTILITY_MORPH_TRANSITION = { duration: 0.22, ease: EASE_IN_OUT };
/**
 * The outgoing panel leaves faster than the incoming one arrives, and the
 * arrival is held back until the box has started resizing. Without that gap
 * the crossfade lands inside the morph and the swap reads as instant.
 */
const UTILITY_SWAP_ENTER = {
  opacity: 1,
  filter: "blur(0px)",
  transition: { duration: 0.18, delay: 0.06, ease: EASE_OUT },
};
const UTILITY_SWAP_EXIT = {
  opacity: 0,
  filter: "blur(6px)",
  transition: { duration: 0.1, ease: EASE_OUT },
};
const UTILITY_SWAP_INITIAL = { opacity: 0, filter: "blur(6px)" };

type Props = {
  store: RendererStore;
  /**
   * Binds this editor instance to a pane-specific note. Defaults to the
   * store's active note, which is the primary pane's active tab (ADR-0021).
   */
  selectNoteId?: (state: RendererState) => string | null;
  focusOnOpen?: boolean;
};

type CachedNote = {
  state: EditorState;
  revision: number;
  /** The last document this device knew to be durable; the merge base for remote changes. */
  baseDoc: ProseMirrorNode;
  /** The store record identity this entry already reflects, so acks never read as remote edits. */
  seenJson: unknown;
  bounded: BoundedDocument | null;
  searchState: EditorState | null;
  scrollTop: number;
  wholeSelected: boolean;
  derivedTitle: string;
};

type SlashMenu = {
  open: boolean;
  trigger: SlashTrigger;
  query: string;
  index: number;
  x: number;
  y: number;
  openUp: boolean;
};

const closedSlashMenu: SlashMenu = {
  open: false,
  trigger: "/",
  query: "",
  index: 0,
  x: 0,
  y: 0,
  openUp: false,
};

function insertDroppedDrawings(
  view: EditorView,
  files: readonly File[],
  position: number | null,
): void {
  Promise.all(files.map((file) => readExcalidrawImport(file)))
    .then((results) => {
      let at = position;
      for (const result of results) {
        if (!result.ok) {
          showToast({ message: "Could not import the drawing", description: result.reason });
          continue;
        }
        insertExcalidrawScene(view, result.scene, at);
        at = view.state.selection.to;
      }
    })
    .catch((error: unknown) => console.error("excalidraw drop failed", error));
}

function slashMenuEqual(left: SlashMenu, right: SlashMenu): boolean {
  return (
    left.open === right.open &&
    left.trigger === right.trigger &&
    left.query === right.query &&
    left.index === right.index &&
    left.x === right.x &&
    left.y === right.y &&
    left.openUp === right.openUp
  );
}

const SLASH_MENU_WIDTH = 264;
const SLASH_MENU_MAX_HEIGHT = 324;

/** Carries the revision a rejected save attempted, for the conflict retry. */
class SaveAttemptError extends Error {
  constructor(
    override readonly cause: unknown,
    readonly expectedRevision: number,
  ) {
    super("save attempt rejected");
  }
}

function afterNextPaint(callback: () => void): () => void {
  let frame: number | null = null;
  let timeout: number | null = null;
  function cancel() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    if (timeout !== null) window.clearTimeout(timeout);
    frame = null;
    timeout = null;
  }
  function run() {
    cancel();
    callback();
  }
  frame = window.requestAnimationFrame(() => {
    frame = null;
    if (timeout !== null) window.clearTimeout(timeout);
    timeout = window.setTimeout(run, 0);
  });
  timeout = window.setTimeout(run, AFTER_PAINT_FALLBACK_MS);
  return cancel;
}

function emptyDocument(): ProseMirrorNode {
  return productSchema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph" }] });
}

function createEditorState(document: ProseMirrorNode, plugins: readonly Plugin[]): EditorState {
  return EditorState.create({
    doc: document,
    plugins,
  });
}

function createSearchState(document: ProseMirrorNode): EditorState {
  return EditorState.create({ doc: document, plugins: [createSearchPlugin()] });
}

function createCachedNote(
  record: DocumentRecord,
  document: ProseMirrorNode,
  extraPlugins: readonly Plugin[],
  viewportHeight: number,
): CachedNote {
  const bounded = shouldUseBoundedEditor(document) ? createBoundedDocument(document) : null;
  bounded?.narrowWindow(0, viewportHeight);
  return {
    state: createEditorState(bounded?.windowDocument() ?? document, extraPlugins),
    revision: record.revision,
    baseDoc: document,
    seenJson: record.documentJson,
    bounded,
    searchState: null,
    scrollTop: 0,
    wholeSelected: false,
    derivedTitle: deriveTitle(document),
  };
}

function isStarterDocument(document: ProseMirrorNode): boolean {
  const first = document.firstChild;
  return (
    first !== null &&
    first.type.name === "heading" &&
    document.childCount <= 2 &&
    document.textContent === STARTER_TITLE
  );
}

/**
 * A freshly created note opens with its "Untitled" heading selected so typing
 * immediately replaces the placeholder title. Applied outside
 * dispatchTransaction on purpose: the programmatic selection must not open the
 * bubble menu.
 */
function selectStarterTitle(view: EditorView, entry: CachedNote): void {
  const document = view.state.doc;
  const first = document.firstChild;
  if (!first || !isStarterDocument(document)) return;
  const next = view.state.apply(
    view.state.tr.setSelection(TextSelection.create(document, 1, 1 + first.content.size)),
  );
  view.updateState(next);
  entry.state = next;
}

type JumpTarget =
  | { kind: "display-rows" }
  | { kind: "markdown-lines"; document: ProseMirrorNode; index: DocumentLineIndex };

const DISPLAY_ROWS_TARGET: JumpTarget = { kind: "display-rows" };

type MarkdownLineJumpTarget = Extract<JumpTarget, { kind: "markdown-lines" }>;

function boundedJumpTarget(
  entry: CachedNote | null,
  storedMarkdown: (entry: CachedNote | null, document: ProseMirrorNode) => string | undefined,
): MarkdownLineJumpTarget | null {
  if (!entry?.bounded) {
    return null;
  }
  const document = entry.bounded.fullDocument();
  return {
    kind: "markdown-lines",
    document,
    index: buildDocumentLineIndex(document, storedMarkdown(entry, document)),
  };
}

function readSelection(state: EditorState, windowStart: number) {
  const { $from } = state.selection;
  return {
    blockIndex: windowStart + $from.index(0),
    offset: $from.depth === 0 ? 0 : $from.pos - $from.start(1),
  };
}

function selectNoAssistant(): boolean {
  return false;
}

function selectStoreActiveNote(state: RendererState): string | null {
  return state.activeNoteId;
}

const LINK_MENU_SHORTCUT_IDS = ["openLink"] as const;

function selectSettingsDocument(state: RendererState) {
  return state.settings;
}

function fullDocumentText(document: ProseMirrorNode): string {
  return document.textBetween(0, document.content.size, "\n\n", (leaf) =>
    leaf.type === productSchema.nodes.hard_break ? "\n" : "",
  );
}

function fullDocumentHtml(document: ProseMirrorNode): string {
  const container = window.document.createElement("div");
  container.append(DOMSerializer.fromSchema(productSchema).serializeFragment(document.content));
  return container.innerHTML;
}

function activeThreadOf(menu: AnnotationMenuState): string {
  return menu.open ? menu.threadId : "";
}

type ConnectedBubbleMenuProps = Omit<ComponentProps<typeof BubbleMenu>, "state"> & {
  menus: EditorMenuStore;
};

function ConnectedBubbleMenu({ menus, ...props }: ConnectedBubbleMenuProps) {
  const state = useEditorMenu(menus, "bubble");
  return <BubbleMenu state={state} {...props} />;
}

type ConnectedLinkMenuProps = Omit<ComponentProps<typeof LinkMenu>, "state"> & {
  menus: EditorMenuStore;
};

function ConnectedLinkMenu({ menus, ...props }: ConnectedLinkMenuProps) {
  const state = useEditorMenu(menus, "link");
  return <LinkMenu state={state} {...props} />;
}

type ConnectedAnnotationMenuProps = Omit<
  ComponentProps<typeof AnnotationMenu>,
  "state" | "thread"
> & {
  menus: EditorMenuStore;
  annotations: RendererState["annotations"];
};

function ConnectedAnnotationMenu({ menus, annotations, ...props }: ConnectedAnnotationMenuProps) {
  const state = useEditorMenu(menus, "annotation");
  const thread = state.threadId ? (annotations.get(state.threadId) ?? null) : null;
  return <AnnotationMenu state={state} thread={thread} {...props} />;
}

export function NoteEditor({
  store,
  selectNoteId = selectStoreActiveNote,
  focusOnOpen = true,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const imageTouchActionsRef = useRef<ImageTouchActions | null>(null);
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
  const viewRef = useRef<EditorView | null>(null);
  const cacheRef = useRef(new EditorWorkingSet<CachedNote>(EDITOR_WORKING_SET_LIMIT));
  const dirtyNoteIdsRef = useRef(new Set<string>());
  const activeIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const deferredSavesRef = useRef(new Map<string, () => void>());
  const boundedSearchTimerRef = useRef<number | null>(null);
  const [failedSaveNoteIds, setFailedSaveNoteIds] = useState<ReadonlySet<string>>(new Set());
  const saveSequencerRef = useRef<SaveSequencer | null>(null);
  if (saveSequencerRef.current === null) {
    saveSequencerRef.current = new SaveSequencer((failures) => {
      setFailedSaveNoteIds(new Set(failures.map(({ noteId }) => noteId)));
    });
  }
  const jumpInputRef = useRef<HTMLInputElement>(null);
  const jumpTargetRef = useRef<JumpTarget | null>(null);
  const displayRowLayoutCache = useRef(createDisplayRowLayoutCache());
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState("");
  const [jumpLineCount, setJumpLineCount] = useState(1);
  const [jumpCaretLine, setJumpCaretLine] = useState(1);
  const jumpOpenRef = useRef(jumpOpen);
  jumpOpenRef.current = jumpOpen;
  const jumpFieldId = useId();
  const composingRef = useRef(false);
  const pendingWindowRef = useRef<number | null>(null);
  const pendingRemoteRef = useRef<string | null>(null);
  const scrollHostRef = useRef<HTMLElement | null>(null);
  const scrollTopRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const boundedSurfaceKeyRef = useRef("");
  const [slashMenu, setSlashMenu] = useState<SlashMenu>(closedSlashMenu);
  const [mediaLibraryKind, setMediaLibraryKind] = useState<LibraryMediaKind | null>(null);
  const slashMenuRef = useRef(slashMenu);
  slashMenuRef.current = slashMenu;
  const slashDismissedRef = useRef(false);
  const slashSelectedRef = useRef<HTMLButtonElement | null>(null);
  const attachSlashSelected = useCallback((node: HTMLButtonElement | null) => {
    slashSelectedRef.current = node;
  }, []);
  useLayoutEffect(() => {
    if (slashMenu.open) slashSelectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [slashMenu.open, slashMenu.index, slashMenu.query]);
  const menusRef = useRef<EditorMenuStore | null>(null);
  if (menusRef.current === null) menusRef.current = createEditorMenuStore();
  const menus = menusRef.current;
  const bubbleFrameRef = useRef<number | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const caretMenuFrameRef = useRef<number | null>(null);
  const caretMenuSelectionSetRef = useRef(false);
  const bubbleMenuHostRef = useRef<HTMLDivElement>(null);
  const bubbleDismissedRef = useRef<{ from: number; to: number } | null>(null);
  const assistant = providedAssistant();
  const assistantEnabled = useRendererSelector(
    store,
    assistant?.selectEnabled ?? selectNoAssistant,
  );
  const getActiveView = useCallback(() => viewRef.current, []);
  const getActiveNoteId = useCallback(() => activeIdRef.current, []);
  const ImageDialogs = providedImageDialogs();
  const linkMenuHostRef = useRef<HTMLDivElement>(null);
  const linkHoverCloseTimerRef = useRef<number | null>(null);
  const annotationMenuHostRef = useRef<HTMLDivElement>(null);
  const annotationHoverCloseTimerRef = useRef<number | null>(null);
  const annotations = useRendererSelector(store, selectAnnotations);
  const imageMenuTriggerRef = useRef<HTMLSpanElement>(null);
  const [imageMenuImageId, setImageMenuImageId] = useState<string | null>(null);
  const [imageDialog, setImageDialog] = useState<ImageDialog | null>(null);
  const dragHandleRef = useRef<DragHandleController | null>(null);
  const blockMenuTriggerRef = useRef<HTMLSpanElement>(null);
  const [blockMenuPos, setBlockMenuPos] = useState<number | null>(null);
  const activeNoteId = useRendererSelector(store, selectNoteId);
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
  const annotationDecorationInputsRef = useRef(annotationDecorationInputs);
  annotationDecorationInputsRef.current = annotationDecorationInputs;
  useEffect(() => {
    const view = viewRef.current;
    if (view) setNoteAnnotationDecorations(view, activeIdRef.current, annotationDecorationInputs);
  }, [annotationDecorationInputs]);
  const settingsDocument = useRendererSelector(store, selectSettingsDocument);
  const editorSettings = projectSettings(settingsDocument);
  const blockDragHandle = editorSettings.blockDragHandle;
  const linkHints = useShortcutHints(store, LINK_MENU_SHORTCUT_IDS);
  const extensionPluginsRef = useRef<Plugin[] | null>(null);
  if (extensionPluginsRef.current === null) {
    extensionPluginsRef.current = providedPlugins(store);
  }
  const extensionPlugins = extensionPluginsRef.current;
  const jumpToDocumentEdgeRef = useRef<(edge: DocumentEdge) => void>(() => undefined);
  const vimHostRef = useRef<VimHost | null>(null);
  if (vimHostRef.current === null) {
    vimHostRef.current = {
      enabled: () => usesVimMode(store.getState().settings),
      noteKey: () => activeIdRef.current,
      undo: () => {
        const entry = activeEntry();
        if (!entry?.bounded) return false;
        if (entry.bounded.undo()) {
          rebuildBoundedSearchState(entry);
          installBoundedWindow(entry, true);
          schedulePendingSave();
        }
        return true;
      },
      redo: () => {
        const entry = activeEntry();
        if (!entry?.bounded) return false;
        if (entry.bounded.redo()) {
          rebuildBoundedSearchState(entry);
          installBoundedWindow(entry, true);
          schedulePendingSave();
        }
        return true;
      },
      write: () => {
        const noteId = activeIdRef.current;
        if (!noteId) return;
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        void saveNow(noteId).catch(reportBackgroundSaveFailure);
      },
      quit: () => {
        const noteId = activeIdRef.current;
        if (noteId && opensNotesInTabs(store.getState().settings)) closeTab(store, noteId);
      },
      jumpToLine: (line) => jumpToLineFromVim(line),
      documentEdge: (edge) => {
        const entry = activeEntry();
        if (!entry?.bounded) return false;
        jumpToDocumentEdgeRef.current(edge);
        return true;
      },
      windowStep: (direction) => {
        const entry = activeEntry();
        const bounded = entry?.bounded;
        if (!entry || !bounded) return false;
        const growing =
          direction === 1
            ? bounded.windowEnd() < bounded.targetEnd()
            : bounded.windowStart() > bounded.targetStart();
        if (growing) {
          windowGrowth.flush();
          return true;
        }
        const canShift =
          direction === 1 ? bounded.windowEnd() < bounded.blockCount() : bounded.windowStart() > 0;
        if (!canShift) return false;
        moveBoundedWindow(entry, bounded.windowStart() + direction * WINDOW_SHIFT);
        return true;
      },
      scrollContainer: () => scrollHostRef.current,
      clipboard: {
        write: (text) => {
          void navigator.clipboard?.writeText(text).catch(noop);
        },
        read: () => navigator.clipboard?.readText().catch(() => "") ?? Promise.resolve(""),
      },
    };
  }
  const vimHost = vimHostRef.current;
  const editorPluginsRef = useRef<Plugin[] | null>(null);
  if (editorPluginsRef.current === null) {
    editorPluginsRef.current = [
      createVimPlugin(vimHost),
      ...extensionPlugins,
      ...createProductPlugins(),
      createTypewriterPlugin({
        enabled: () => usesTypewriterScrolling(store.getState().settings),
        scrollContainer: () => scrollHostRef.current,
      }),
      createFocusDimPlugin(() => dimsFocusParagraphs(store.getState().settings)),
      createLineNumbersPlugin({
        enabled: () => showsEditorLineNumbers(store.getState().settings),
        firstNumber: () => {
          const bounded = activeEntry()?.bounded;
          return bounded ? 1 + linesBefore(bounded.fullDocument(), bounded.windowStart()) : 1;
        },
      }),
    ];
  }
  const editorPlugins = editorPluginsRef.current;
  const preparedDocumentsRef = useRef<ReturnType<typeof preparedEditorDocuments> | null>(null);
  if (preparedDocumentsRef.current === null) {
    preparedDocumentsRef.current = preparedEditorDocuments(store);
  }
  const preparedDocuments = preparedDocumentsRef.current;
  const windowGrowthRef = useRef<ReturnType<typeof createWindowGrowth> | null>(null);
  if (windowGrowthRef.current === null) {
    windowGrowthRef.current = createWindowGrowth({
      view: () => viewRef.current,
      bounded: () => activeEntry()?.bounded ?? null,
      scrollHost: () => scrollHostRef.current,
      paused: () =>
        composingRef.current ||
        (viewRef.current?.composing ?? false) ||
        dragHandleRef.current?.isDragging() === true,
      installed: (state) => {
        const entry = activeEntry();
        if (!entry) return;
        entry.state = state;
        syncBoundedSurface(entry);
      },
    });
  }
  const windowGrowth = windowGrowthRef.current;

  function restoreScrollTop(scrollTop: number): void {
    const scrollHost = scrollHostRef.current;
    // Writing scrollTop forces a synchronous layout, so an unchanged offset is not written.
    if (!scrollHost || scrollTop === scrollTopRef.current) return;
    scrollHost.scrollTop = scrollTop;
    scrollTopRef.current = scrollHost.scrollTop;
  }

  function activeEntry(): CachedNote | null {
    const noteId = activeIdRef.current;
    return noteId ? (cacheRef.current.get(noteId) ?? null) : null;
  }

  function pruneEditorWorkingSet(): void {
    const protectedIds = new Set(dirtyNoteIdsRef.current);
    if (activeIdRef.current) protectedIds.add(activeIdRef.current);
    cacheRef.current.prune(protectedIds);
  }

  function syncBoundedSurface(entry: CachedNote): void {
    const bounded = entry.bounded;
    const view = viewRef.current;
    if (!bounded || !view) {
      boundedSurfaceKeyRef.current = "";
      beforeSpacerRef.current?.style.setProperty("height", "0px");
      afterSpacerRef.current?.style.setProperty("height", "0px");
      view?.dom.removeAttribute("aria-describedby");
      view?.dom.removeAttribute("aria-label");
      if (accessibleDocumentRef.current) {
        accessibleDocumentRef.current.disabled = true;
        accessibleDocumentRef.current.tabIndex = -1;
      }
      return;
    }
    const surfaceKey = `${bounded.windowStart()}:${bounded.windowEnd()}:${bounded.blockCount()}`;
    if (surfaceKey === boundedSurfaceKeyRef.current) return;
    boundedSurfaceKeyRef.current = surfaceKey;
    if (accessibleDocumentRef.current) {
      accessibleDocumentRef.current.disabled = false;
      accessibleDocumentRef.current.tabIndex = 0;
    }
    beforeSpacerRef.current?.style.setProperty(
      "height",
      `${bounded.windowStart() * VIRTUAL_BLOCK_HEIGHT}px`,
    );
    afterSpacerRef.current?.style.setProperty(
      "height",
      `${(bounded.blockCount() - bounded.windowEnd()) * VIRTUAL_BLOCK_HEIGHT}px`,
    );
    view.dom.setAttribute(
      "aria-label",
      `Note editor, blocks ${bounded.targetStart() + 1} through ${bounded.targetEnd()} of ${bounded.blockCount()}. Tab to read the full note.`,
    );
  }

  function rebuildBoundedSearchState(entry: CachedNote): void {
    const bounded = entry.bounded;
    if (!bounded) return;
    const followed = entry.searchState
      ? followSearchDocument(entry.searchState, bounded.fullDocument())
      : null;
    if (followed) {
      entry.searchState = followed;
      return;
    }
    const previous = entry.searchState
      ? getSearchState({
          state: entry.searchState,
          dispatch: () => undefined,
          focus: () => undefined,
        })
      : undefined;
    let state = createSearchState(bounded.fullDocument());
    if (previous?.term) {
      state = state.apply(
        state.tr.setMeta(searchPluginKey, {
          term: previous.term,
          options: previous.options,
          current: previous.current,
        }),
      );
    }
    entry.searchState = state;
  }

  function installBoundedWindow(entry: CachedNote, focus: boolean, rebuild = true): void {
    const bounded = entry.bounded;
    const view = viewRef.current;
    if (!bounded || !view) return;
    if (rebuild) {
      entry.state = carryVimState(
        entry.state,
        createEditorState(bounded.windowDocument(), editorPlugins),
      );
      const remembered = bounded.selection();
      if (
        remembered &&
        remembered.blockIndex >= bounded.windowStart() &&
        remembered.blockIndex < bounded.windowEnd()
      ) {
        const position = topLevelTextPosition(
          entry.state.doc,
          remembered.blockIndex - bounded.windowStart(),
          remembered.offset,
        );
        entry.state = entry.state.apply(
          entry.state.tr.setSelection(TextSelection.create(entry.state.doc, position)),
        );
      }
    }
    view.updateState(entry.state);
    const searchState = entry.searchState
      ? getSearchState({
          state: entry.searchState,
          dispatch: () => undefined,
          focus: () => undefined,
        })
      : undefined;
    if (searchState?.term) {
      setSearch(view, searchState.term, searchState.options);
      entry.state = view.state;
    }
    // A rebuilt window starts from a fresh plugin state, so anchors would sit
    // unpainted until the next store change without pushing appearance back in.
    setNoteAnnotationDecorations(view, activeIdRef.current, annotationDecorationInputsRef.current);
    entry.state = view.state;
    syncBoundedSurface(entry);
    if (focus) view.focus();
  }

  function moveBoundedWindow(entry: CachedNote, requestedStart: number): void {
    const bounded = entry.bounded;
    if (!bounded) return;
    if (composingRef.current) {
      pendingWindowRef.current = requestedStart;
      return;
    }
    const view = viewRef.current;
    if (view?.hasFocus()) {
      bounded.rememberSelection(readSelection(view.state, bounded.windowStart()));
    }
    if (bounded.moveWindow(requestedStart)) {
      installBoundedWindow(entry, view?.hasFocus() ?? false);
    }
  }

  /**
   * Shows a bounded note from the block at the top of its remembered viewport,
   * rendering only what fills the screen and growing the rest when idle
   * (ADR-0060).
   */
  function presentBoundedNote(entry: CachedNote, bounded: BoundedDocument): void {
    const view = viewRef.current;
    const scrollHost = scrollHostRef.current;
    if (!view) return;
    const viewport = bounded.viewport();
    const selection = bounded.selection();
    const narrowed = bounded.narrowWindow(
      viewport?.blockIndex ?? bounded.targetStart(),
      viewportHeightRef.current,
    );
    installBoundedWindow(entry, false, narrowed);
    const restored =
      viewport !== null &&
      scrollHost !== null &&
      restoreViewport(view, scrollHost, viewport, bounded.windowStart());
    if (restored && scrollHost) scrollTopRef.current = scrollHost.scrollTop;
    else restoreScrollTop(entry.scrollTop);
    windowGrowth.start(selection);
  }

  /**
   * The annotation effect skips a switch because its inputs belong to the
   * incoming note, so the note is painted here once its state is installed.
   * The switch closed the annotation menu, so no thread is active. Applied
   * outside dispatchTransaction so painting cannot reopen a caret menu.
   */
  function paintIncomingAnnotations(view: EditorView, entry: CachedNote): void {
    setNoteAnnotationDecorations(
      {
        get state() {
          return view.state;
        },
        dispatch: (transaction) => view.updateState(view.state.apply(transaction)),
      },
      activeIdRef.current,
      { ...annotationDecorationInputsRef.current, activeThreadId: "" },
    );
    entry.state = view.state;
  }

  async function persistOnce(noteId: string): Promise<number | null> {
    const cached = cacheRef.current.get(noteId);
    const record = store.getState().documents.get(noteId);
    if (!cached || !record) return null;
    const document = cached.bounded?.fullDocument() ?? cached.state.doc;
    const at = Date.now();
    const documentJson = document.toJSON();
    preparedDocuments.stage(noteId, documentJson, document);
    cached.seenJson = documentJson;
    const source = {
      documentJson,
      markdown: serializeProductMarkdown(document),
      wordCount: countWords(document),
      expectedRevision: record.revision,
    };
    const operations: WorkspaceOperation[] = documentSaveOperations(
      document,
      noteId,
      source,
      store.getState().tasks,
      at,
    );
    const title = deriveTitle(document);
    if (title !== cached.derivedTitle) {
      cached.derivedTitle = title;
      operations.push({ type: "rename_node", id: noteId, title, at });
    }
    try {
      await commitOperations(store, operations);
    } catch (error) {
      throw new SaveAttemptError(error, record.revision);
    }
    const entry = cacheRef.current.get(noteId);
    const saved = store.getState().documents.get(noteId);
    if (entry && saved) {
      entry.revision = saved.revision;
      entry.baseDoc = document;
      const current = entry.bounded?.fullDocument() ?? entry.state.doc;
      if (saved.documentJson === documentJson && current.eq(document)) {
        dirtyNoteIdsRef.current.delete(noteId);
      }
    }
    pruneEditorWorkingSet();
    return record.revision;
  }

  function persistCurrentDocument(noteId: string): Promise<void> {
    let lastRevision: number | null = null;
    return saveWithConflictRetry({
      attempt: async () => {
        try {
          lastRevision = await persistOnce(noteId);
        } catch (error) {
          if (error instanceof SaveAttemptError) {
            lastRevision = error.expectedRevision;
            throw error.cause;
          }
          throw error;
        }
      },
      adoptFresh: () => {
        const fresh = store.getState().documents.get(noteId);
        if (!fresh || fresh.revision === lastRevision) return false;
        adoptRecord(noteId, fresh);
        return true;
      },
      isConflict: isRevisionConflict,
      retries: SAVE_CONFLICT_RETRIES,
    });
  }

  /**
   * Turns the editor's document into `target` through a remote transaction so
   * plugin state, decorations and undo history map across; a detached entry
   * applies it to its cached state, the entry on screen dispatches it so the
   * view and menus follow. Only when no step can express the change is the
   * state rebuilt.
   */
  function applyRemoteToEntry(entry: CachedNote, target: ProseMirrorNode, onScreen: boolean): void {
    const view = viewRef.current;
    const application = buildRemoteTr(entry.state, target);
    if (application.kind === "unchanged") return;
    if (application.kind === "transaction") {
      if (onScreen && view) view.dispatch(application.tr);
      else entry.state = entry.state.apply(application.tr);
      return;
    }
    const head = Math.min(entry.state.selection.head, target.content.size);
    const rebuilt = carryVimState(entry.state, createEditorState(target, editorPlugins));
    entry.state = rebuilt.apply(
      rebuilt.tr.setSelection(TextSelection.near(rebuilt.doc.resolve(head))),
    );
    if (onScreen && view) {
      view.updateState(entry.state);
      setNoteAnnotationDecorations(
        view,
        activeIdRef.current,
        annotationDecorationInputsRef.current,
      );
      entry.state = view.state;
    }
  }

  function installRemoteDocument(
    noteId: string,
    entry: CachedNote,
    document: ProseMirrorNode,
    base: ProseMirrorNode,
  ): void {
    const view = viewRef.current;
    const onScreen = activeIdRef.current === noteId && view !== null;
    entry.baseDoc = base;
    entry.wholeSelected = false;
    if (entry.bounded) {
      if (!shouldUseBoundedEditor(document)) {
        entry.bounded = null;
        entry.searchState = null;
        applyRemoteToEntry(entry, document, onScreen);
        if (onScreen) syncBoundedSurface(entry);
        return;
      }
      const windowChanged = entry.bounded.adoptRemoteDocument(document);
      if (onScreen && searchRef.current.searchOpen) rebuildBoundedSearchState(entry);
      else entry.searchState = null;
      if (windowChanged) applyRemoteToEntry(entry, entry.bounded.windowDocument(), onScreen);
      if (onScreen) syncBoundedSurface(entry);
      return;
    }
    if (shouldUseBoundedEditor(document)) {
      entry.bounded = createBoundedDocument(document);
      entry.searchState = null;
      if (onScreen) installBoundedWindow(entry, view?.hasFocus() ?? false);
      else entry.state = createEditorState(entry.bounded.windowDocument(), editorPlugins);
      return;
    }
    applyRemoteToEntry(entry, document, onScreen);
    if (onScreen) syncBoundedSurface(entry);
  }

  /**
   * Brings a cached note in line with a store record that changed underneath
   * it. A record the entry already produced (its own staged save, or the
   * acknowledgement bumping its revision) only moves the revision. Anything
   * else is a remote write: a clean detached entry is simply dropped, a clean
   * visible one adopts the document in place, and a dirty one merges at block
   * granularity and stays dirty so the merged body is saved. While the user
   * is composing text the change waits for the composition to end.
   */
  function adoptRecord(noteId: string, record: DocumentRecord): void {
    const entry = cacheRef.current.peek(noteId);
    if (!entry) return;
    if (record.documentJson === entry.seenJson) {
      entry.revision = record.revision;
      return;
    }
    const onScreen = activeIdRef.current === noteId && viewRef.current !== null;
    if (onScreen && composingRef.current) {
      pendingRemoteRef.current = noteId;
      return;
    }
    entry.seenJson = record.documentJson;
    entry.revision = record.revision;
    const incoming = preparedDocuments.documentFor(record);
    const current = entry.bounded?.fullDocument() ?? entry.state.doc;
    if (!dirtyNoteIdsRef.current.has(noteId)) {
      if (current.eq(incoming)) {
        entry.baseDoc = incoming;
        return;
      }
      if (!onScreen) {
        cacheRef.current.delete(noteId);
        return;
      }
      installRemoteDocument(noteId, entry, incoming, incoming);
      return;
    }
    const merged = mergeDocuments(entry.baseDoc, current, incoming);
    installRemoteDocument(noteId, entry, merged, incoming);
    if (onScreen) schedulePendingSave();
  }

  function saveNow(noteId: string): Promise<void> {
    return saveSequencerRef.current!.enqueue(noteId, () => persistCurrentDocument(noteId));
  }

  function reportBackgroundSaveFailure(error: unknown): void {
    console.error("save rejected", error);
  }

  /**
   * A note switch moves the pending save of the note being left past the next
   * paint, so serializing it does not land in the navigation task. The entry
   * stays dirty, which keeps it out of eviction until the save settles.
   */
  function deferPendingSave(): void {
    const noteId = activeIdRef.current;
    if (saveTimerRef.current === null) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    if (!noteId || deferredSavesRef.current.has(noteId)) return;
    const cancel = afterNextPaint(() => {
      deferredSavesRef.current.delete(noteId);
      void saveNow(noteId).catch(reportBackgroundSaveFailure);
    });
    deferredSavesRef.current.set(noteId, cancel);
  }

  function cancelDeferredSave(noteId: string): void {
    deferredSavesRef.current.get(noteId)?.();
    deferredSavesRef.current.delete(noteId);
  }

  async function flushPendingSave(): Promise<void> {
    const deferred = [...deferredSavesRef.current];
    deferredSavesRef.current.clear();
    const deferredSaves = deferred.map(([noteId, cancel]) => {
      cancel();
      return saveNow(noteId).catch(() => undefined);
    });
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      if (activeIdRef.current) {
        await saveNow(activeIdRef.current).catch(() => undefined);
      }
    }
    await Promise.all(deferredSaves);
    await saveSequencerRef.current!.flush();
  }

  function schedulePendingSave(): void {
    if (activeIdRef.current) dirtyNoteIdsRef.current.add(activeIdRef.current);
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (activeIdRef.current) {
        void saveNow(activeIdRef.current).catch(reportBackgroundSaveFailure);
      }
    }, SAVE_DEBOUNCE_MS);
  }

  function cancelBoundedSearchRefresh(): void {
    if (boundedSearchTimerRef.current === null) return;
    window.clearTimeout(boundedSearchTimerRef.current);
    boundedSearchTimerRef.current = null;
  }

  function scheduleBoundedSearchRefresh(): void {
    cancelBoundedSearchRefresh();
    boundedSearchTimerRef.current = window.setTimeout(() => {
      boundedSearchTimerRef.current = null;
      const entry = activeEntry();
      if (!searchRef.current.searchOpen || !entry?.bounded) return;
      rebuildBoundedSearchState(entry);
      searchRef.current.syncMatchInfo();
    }, BOUNDED_SEARCH_REFRESH_MS);
  }

  function cancelBubbleMeasure(): void {
    if (bubbleFrameRef.current === null) return;
    window.cancelAnimationFrame(bubbleFrameRef.current);
    bubbleFrameRef.current = null;
  }

  function cancelScrollFrame(): void {
    if (scrollFrameRef.current === null) return;
    window.cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = null;
  }

  function closeBubbleMenu(): void {
    cancelBubbleMeasure();
    menus.set("bubble", closedBubbleMenu);
  }

  function bubbleMenuSuppressed(state: EditorState): boolean {
    return (
      state.selection.empty ||
      menus.get("link").editing ||
      bubbleDismissedRef.current !== null ||
      isVimVisual(state, vimHost.enabled())
    );
  }

  function scheduleBubbleMeasure(): void {
    if (bubbleFrameRef.current !== null) return;
    bubbleFrameRef.current = window.requestAnimationFrame(() => {
      bubbleFrameRef.current = null;
      const view = viewRef.current;
      if (!view) return;
      menus.set(
        "bubble",
        bubbleMenuSuppressed(view.state) ? closedBubbleMenu : computeBubbleMenu(view),
      );
    });
  }

  /**
   * The caret's link and annotation menus are measured once per frame, like
   * the bubble menu, so typing inside a link or anchor neither forces a layout
   * right after `updateState` nor re-renders a menu for every key.
   */
  function scheduleCaretMenus(selectionSet: boolean): void {
    caretMenuSelectionSetRef.current ||= selectionSet;
    if (caretMenuFrameRef.current !== null) return;
    caretMenuFrameRef.current = window.requestAnimationFrame(() => {
      caretMenuFrameRef.current = null;
      const view = viewRef.current;
      if (view) syncCaretMenus(view);
    });
  }

  function cancelCaretMenus(): void {
    caretMenuSelectionSetRef.current = false;
    if (caretMenuFrameRef.current === null) return;
    window.cancelAnimationFrame(caretMenuFrameRef.current);
    caretMenuFrameRef.current = null;
  }

  function syncCaretMenus(view: EditorView): void {
    const { state } = view;
    const linkMenu = menus.get("link");
    if (!linkMenu.editing) {
      const cursorLink = linkAtCursor(state);
      if (cursorLink) {
        cancelLinkHoverClose();
        showLinkMenu(view, cursorLink, "caret");
      } else if (linkMenu.open && linkMenu.source !== "hover") {
        menus.set("link", closedLinkMenu);
      }
    }
    if (caretMenuSelectionSetRef.current) {
      caretMenuSelectionSetRef.current = false;
      syncAnnotationMenuToSelection(state);
    }
  }

  function dispatchTransaction(transaction: Transaction): void {
    const view = viewRef.current;
    const entry = activeEntry();
    if (!view || !entry) return;
    const next = view.state.apply(transaction);
    const remote = transaction.getMeta(REMOTE_APPLY_META) === true;
    view.updateState(next);
    entry.state = next;
    if (entry.bounded) {
      entry.bounded.rememberSelection(readSelection(next, entry.bounded.windowStart()));
      const replaceWholeDocument = entry.wholeSelected && transaction.docChanged;
      if (transaction.selectionSet && !transaction.docChanged) {
        entry.wholeSelected = next.selection instanceof AllSelection;
      }
      if (transaction.docChanged && !remote) {
        if (replaceWholeDocument) {
          entry.bounded.replaceWholeWindow(next.doc, Date.now());
        } else {
          entry.bounded.replaceWindow(next.doc, Date.now());
        }
        entry.wholeSelected = false;
        if (searchRef.current.searchOpen) scheduleBoundedSearchRefresh();
        else entry.searchState = null;
        syncBoundedSurface(entry);
      }
    }
    if (transaction.docChanged && !remote) schedulePendingSave();
    if (transaction.docChanged && searchRef.current.searchOpen && (remote || !entry.bounded)) {
      searchRef.current.syncMatchInfo();
    }
    if (transaction.docChanged) dragHandleRef.current?.hide();
    const dismissed = bubbleDismissedRef.current;
    if (
      dismissed &&
      (dismissed.from !== next.selection.from || dismissed.to !== next.selection.to)
    ) {
      bubbleDismissedRef.current = null;
    }
    if (bubbleMenuSuppressed(next)) closeBubbleMenu();
    else scheduleBubbleMeasure();
    scheduleCaretMenus(transaction.selectionSet);
    const menu = slashMenuState(next);
    if (!menu.open) {
      slashDismissedRef.current = false;
      if (slashMenuRef.current.open) setSlashMenu(closedSlashMenu);
      return;
    }
    if (slashDismissedRef.current) return;
    const coords = view.coordsAtPos(next.selection.from);
    const openUp = coords.bottom + 4 + SLASH_MENU_MAX_HEIGHT > window.innerHeight;
    setSlashMenu((previous) => {
      const nextSlashMenu: SlashMenu = {
        open: true,
        trigger: menu.trigger,
        query: menu.query,
        index:
          previous.query === menu.query && previous.trigger === menu.trigger ? previous.index : 0,
        x: Math.max(12, Math.min(coords.left, window.innerWidth - SLASH_MENU_WIDTH - 12)),
        y: openUp ? coords.top - 4 : coords.bottom + 4,
        openUp,
      };
      return slashMenuEqual(previous, nextSlashMenu) ? previous : nextSlashMenu;
    });
  }

  function runSlashAction(view: EditorView, action: SlashAction | null): void {
    if (action === "pick-image") {
      setMediaLibraryKind("image");
      return;
    }
    if (action === "pick-video") {
      setMediaLibraryKind("video");
      return;
    }
    if (action === "open-emoji") {
      view.dispatch(view.state.tr.insertText(":"));
      view.focus();
      return;
    }
    if (action === "dictate") {
      assistant?.dictate?.();
      return;
    }
    if (action === "import-excalidraw") {
      pickExcalidrawFile()
        .then((scene) => {
          if (scene === null || viewRef.current !== view) return;
          insertExcalidrawScene(view, scene, null);
          view.focus();
        })
        .catch((error: unknown) => console.error("excalidraw import failed", error));
    }
  }

  function selectLibraryMedia(blob: MediaBlobPayload): void {
    const view = viewRef.current;
    const noteId = activeIdRef.current;
    const kind = mediaLibraryKind;
    setMediaLibraryKind(null);
    if (!view || !noteId || !kind) return;
    insertLibraryMedia(store, view, noteId, kind, blob);
    view.focus();
  }

  function uploadLibraryMedia(): void {
    const view = viewRef.current;
    const noteId = activeIdRef.current;
    const kind = mediaLibraryKind;
    setMediaLibraryKind(null);
    if (!view || !noteId || !kind) return;
    const pickFiles = kind === "image" ? pickImageFiles : pickVideoFiles;
    pickFiles((files) => {
      if (files.length === 0) return;
      if (kind === "image") insertImages(store, view, noteId, files, null);
      else insertVideos(store, view, noteId, files, null);
      view.focus();
    });
  }

  function insertVideoUrl(): void {
    const view = viewRef.current;
    setMediaLibraryKind(null);
    if (!view) return;
    insertMedia("video")(view.state, view.dispatch);
    view.focus();
  }

  /**
   * The emoji command re-opens the menu under its own trigger, so closing on the
   * way out would immediately hide the picker it just asked for.
   */
  function runSlashCommand(view: EditorView, command: SlashCommand): void {
    const menu = slashMenuRef.current;
    const action = applySlashCommand(view, command, menu.trigger);
    runSlashAction(view, action);
    if (action !== "open-emoji") setSlashMenu(closedSlashMenu);
  }

  /**
   * Escape closes the bubble menu and keeps it closed for the selection it was
   * opened on, so the menu does not pop straight back in on the next
   * transaction the way a plain close would.
   */
  function cancelBubbleMenu(view: EditorView): void {
    const { from, to } = view.state.selection;
    bubbleDismissedRef.current = { from, to };
    closeBubbleMenu();
    view.focus();
  }

  /**
   * The range the link editor would act on: the selection, or the link under a
   * collapsed caret. Null when there is nothing to link, which is also what
   * lets `mod+k` fall through to the command palette.
   */
  function linkEditorRange(): { from: number; to: number; href: string } | null {
    const view = viewRef.current;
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
  function linkToOpen(): string | null {
    const range = linkEditorRange();
    return range && range.href ? range.href : null;
  }

  function openLink(
    href: string,
    target: LinkTarget = defaultLinkTarget(store.getState().settings),
  ): void {
    openLinkAt(target, href).catch((error) => {
      console.error("open link rejected", error);
    });
  }

  function openLinkUnderCaret(): void {
    const href = linkToOpen();
    if (href) openLink(href);
  }

  function openLinkEditor(): void {
    const view = viewRef.current;
    const range = linkEditorRange();
    if (!view || !range) return;
    closeBubbleMenu();
    cancelLinkHoverClose();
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

  /**
   * The range a comment would attach to: the selection, or the anchor under a
   * collapsed caret. Null when there is nothing to comment on, which lets the
   * binding fall through rather than opening an empty composer.
   */
  function annotationEditorRange(): {
    from: number;
    to: number;
    threadId: string;
  } | null {
    const view = viewRef.current;
    if (!view) return null;
    const { selection } = view.state;
    const anchored = selection.empty ? annotationAtCursor(view.state) : null;
    const from = anchored ? anchored.from : selection.from;
    const to = anchored ? anchored.to : selection.to;
    if (from === to) return null;
    return { from, to, threadId: anchored ? anchored.threadId : "" };
  }

  function cancelAnnotationHoverClose(): void {
    if (annotationHoverCloseTimerRef.current === null) return;
    window.clearTimeout(annotationHoverCloseTimerRef.current);
    annotationHoverCloseTimerRef.current = null;
  }

  function showLinkMenu(
    view: EditorView,
    range: { href: string; from: number; to: number },
    source: LinkMenuSource,
  ): void {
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

  function cancelLinkHoverClose(): void {
    if (linkHoverCloseTimerRef.current === null) return;
    window.clearTimeout(linkHoverCloseTimerRef.current);
    linkHoverCloseTimerRef.current = null;
  }

  /**
   * A hovered menu outlives the pointer briefly so the trip from the link to
   * the menu does not close it, and hands back to the link the caret sits in
   * rather than closing over it.
   */
  function scheduleLinkHoverClose(): void {
    cancelLinkHoverClose();
    linkHoverCloseTimerRef.current = window.setTimeout(() => {
      linkHoverCloseTimerRef.current = null;
      const menu = menus.get("link");
      if (!menu.open || menu.editing || menu.source !== "hover") return;
      if (linkMenuHostRef.current?.contains(document.activeElement)) return;
      const view = viewRef.current;
      const caretLink = view ? linkAtCursor(view.state) : null;
      if (view && caretLink) {
        showLinkMenu(view, caretLink, "caret");
      } else {
        menus.set("link", closedLinkMenu);
      }
    }, LINK_HOVER_CLOSE_MS);
  }

  function showAnnotationThread(
    range: AnnotationRange,
    source: "caret" | "hover" | "intent",
    focusComposer: boolean,
  ): void {
    const view = viewRef.current;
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

  function syncAnnotationMenuToSelection(state: EditorState): void {
    const range = annotationAtCursor(state);
    if (range) {
      cancelAnnotationHoverClose();
      showAnnotationThread(range, "caret", false);
      return;
    }
    if (menus.get("annotation").source !== "hover") {
      menus.set("annotation", closedAnnotationMenu);
    }
  }

  function scheduleAnnotationHoverClose(): void {
    cancelAnnotationHoverClose();
    annotationHoverCloseTimerRef.current = window.setTimeout(() => {
      annotationHoverCloseTimerRef.current = null;
      const menu = menus.get("annotation");
      if (!menu.open || menu.source !== "hover") return;
      const view = viewRef.current;
      const caretRange = view ? annotationAtCursor(view.state) : null;
      if (caretRange?.threadId === menu.threadId) {
        showAnnotationThread(caretRange, "caret", false);
      } else {
        menus.set("annotation", closedAnnotationMenu);
      }
    }, ANNOTATION_HOVER_CLOSE_MS);
  }

  function interactWithAnnotationMenu(): void {
    cancelAnnotationHoverClose();
    const current = menus.get("annotation");
    if (!current.open || current.source === "intent") return;
    menus.set("annotation", { ...current, focusComposer: false, source: "intent" });
  }

  function openAnnotationMenu(): void {
    const view = viewRef.current;
    const range = annotationEditorRange();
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

  /**
   * The mark and the thread are written together: the anchor is what makes the
   * thread reachable, so a document that saved without it would leave an
   * unreferenced thread behind.
   */
  function commitNewAnnotation(body: string): void {
    const view = viewRef.current;
    const noteId = activeIdRef.current;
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
  function removeAnnotationThread(): void {
    const view = viewRef.current;
    const { threadId, from, to } = menus.get("annotation");
    const thread = store.getState().annotations.get(threadId);
    const annotationMark = productSchema.marks.annotation;
    if (!thread) return;
    if (view && annotationMark) {
      view.dispatch(view.state.tr.removeMark(from, to, annotationMark));
    }
    deleteAnnotation(store, thread);
  }

  const openAnnotationMenuRef = useRef(openAnnotationMenu);
  openAnnotationMenuRef.current = openAnnotationMenu;
  const annotationEditorRangeRef = useRef(annotationEditorRange);
  annotationEditorRangeRef.current = annotationEditorRange;

  const openLinkEditorRef = useRef(openLinkEditor);
  openLinkEditorRef.current = openLinkEditor;
  const linkEditorRangeRef = useRef(linkEditorRange);
  linkEditorRangeRef.current = linkEditorRange;
  const openLinkUnderCaretRef = useRef(openLinkUnderCaret);
  openLinkUnderCaretRef.current = openLinkUnderCaret;
  const linkToOpenRef = useRef(linkToOpen);
  linkToOpenRef.current = linkToOpen;

  function getSearchTarget(): EditorSearchTarget | null {
    const view = viewRef.current;
    const entry = activeEntry();
    if (!view || !entry?.bounded) return view;
    if (!entry.searchState || boundedSearchTimerRef.current !== null) {
      cancelBoundedSearchRefresh();
      rebuildBoundedSearchState(entry);
    }
    if (!entry.searchState) return view;
    return {
      get state() {
        return entry.searchState as EditorState;
      },
      dispatch(transaction) {
        const current = entry.searchState;
        if (!current) return;
        entry.searchState = current.apply(transaction);
        if (transaction.docChanged) {
          entry.bounded?.replaceFullDocument(entry.searchState.doc, Date.now());
          installBoundedWindow(entry, true);
          schedulePendingSave();
        } else {
          const searchState = getSearchState(this);
          if (searchState) {
            setSearch(view, searchState.term, searchState.options);
            entry.state = view.state;
          }
        }
      },
      focus: () => view.focus(),
      revealPosition(position) {
        const bounded = entry.bounded;
        if (!bounded) return;
        const block = topLevelBlockAtPosition(bounded.fullDocument(), position);
        if (bounded.revealBlock(block)) installBoundedWindow(entry, true);
      },
    };
  }

  function noteTarget(): NoteTarget | null {
    const view = viewRef.current;
    const entry = activeEntry();
    if (!view || !entry) return null;
    if (!entry.bounded) return view;
    return boundedNoteTarget(entry.bounded, () => {
      entry.wholeSelected = false;
      installBoundedWindow(entry, true);
      if (searchRef.current.searchOpen) scheduleBoundedSearchRefresh();
      else entry.searchState = null;
      schedulePendingSave();
    });
  }

  const dismissJumpToLine = useCallback(() => {
    setJumpOpen(false);
  }, []);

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
    const noteId = activeIdRef.current;
    if (!entry || noteId === null) return undefined;
    const record = store.getState().documents.get(noteId);
    if (!record || record.documentJson !== entry.seenJson || !document.eq(entry.baseDoc))
      return undefined;
    return record.markdown;
  }

  const closeJumpToLine = useCallback(() => {
    dismissJumpToLine();
    viewRef.current?.focus();
  }, [dismissJumpToLine]);

  const getEditorSearchTarget = useCallback(() => getSearchTarget(), []);
  const getNoteTarget = useCallback(() => noteTarget(), []);
  const search = useEditorSearch(store, getEditorSearchTarget, {
    onBeforeOpen: dismissJumpToLine,
    enabled: activeNoteId !== null,
  });
  const searchRef = useRef(search);
  searchRef.current = search;

  const toggleJumpToLine = useCallback(() => {
    if (jumpOpenRef.current) {
      closeJumpToLine();
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    search.resetSearch();
    const entry = activeEntry();
    const boundedTarget = boundedJumpTarget(entry ?? null, storedMarkdownFor);
    if (entry?.bounded && boundedTarget) {
      jumpTargetRef.current = boundedTarget;
      setJumpLineCount(boundedTarget.index.lineCount);
      setJumpCaretLine(
        documentLineAt(boundedTarget.index, readSelection(view.state, entry.bounded.windowStart())),
      );
    } else {
      const layout = viewDisplayRowLayout(view, displayRowLayoutCache.current);
      jumpTargetRef.current = DISPLAY_ROWS_TARGET;
      setJumpLineCount(layout.total);
      setJumpCaretLine(displayRowAt(layout, view.state.selection.head));
    }
    setJumpOpen(true);
    requestAnimationFrame(() => {
      jumpInputRef.current?.focus();
      jumpInputRef.current?.select();
    });
  }, [closeJumpToLine, search.resetSearch]);

  const commitJumpToLine = useCallback(() => {
    const target = jumpTargetRef.current;
    const view = viewRef.current;
    if (!target || !view) return;
    if (!jumpToLineTarget(view, target, jumpValue)) return;
    setJumpOpen(false);
    view.focus();
  }, [jumpValue]);

  /**
   * Moves the caret to the row or line `input` names; false when the input
   * names none. Rows are re-measured against the document the view holds now,
   * since the panel may have opened over an older one.
   */
  function jumpToLineTarget(view: EditorView, target: JumpTarget, input: string): boolean {
    if (target.kind === "display-rows") {
      const layout = viewDisplayRowLayout(view, displayRowLayoutCache.current);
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
    const entry = activeEntry();
    const bounded = entry?.bounded;
    if (entry && bounded) {
      bounded.rememberSelection({ blockIndex, offset });
      bounded.revealBlock(blockIndex);
      installBoundedWindow(entry, true);
      const revealed = viewRef.current;
      if (revealed) revealed.dispatch(revealed.state.tr.scrollIntoView());
      return true;
    }
    const position = topLevelTextPosition(view.state.doc, blockIndex, offset);
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, position)).scrollIntoView(),
    );
    return true;
  }

  /** `:N` and `NG` from Vim mode: the panel's jump without the panel. */
  function jumpToLineFromVim(line: number): void {
    const view = viewRef.current;
    const entry = activeEntry();
    if (!view || !entry) return;
    const target = boundedJumpTarget(entry, storedMarkdownFor) ?? DISPLAY_ROWS_TARGET;
    if (jumpToLineTarget(view, target, String(line))) view.focus();
  }

  function handleJumpKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      commitJumpToLine();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeJumpToLine();
    }
  }

  /**
   * Serves a pending reveal from a task surface, which navigates by block
   * identity because the source line moves whenever the note above it changes.
   */
  const revealRequestedBlock = useCallback(() => {
    const view = viewRef.current;
    const noteId = activeIdRef.current;
    const entry = activeEntry();
    if (!view || !entry) return;
    const range = takePendingRangeReveal(noteId);
    if (range) {
      revealRange(entry, range);
      return;
    }
    const document = entry.bounded?.fullDocument() ?? entry.state.doc;
    const blockId = takePendingBlockReveal(noteId);
    if (blockId === null) return;
    const location = findBlockLocation(document, blockId);
    if (!location) return;
    const bounded = entry.bounded;
    if (bounded) {
      bounded.rememberSelection({ blockIndex: location.blockIndex, offset: 0 });
      bounded.revealBlock(location.blockIndex);
      installBoundedWindow(entry, true);
      viewRef.current?.dispatch(viewRef.current.state.tr.scrollIntoView());
      return;
    }
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.near(view.state.doc.resolve(location.position)))
        .scrollIntoView(),
    );
    view.focus();
  }, []);

  useEffect(() => registerBlockReveal(revealRequestedBlock), [revealRequestedBlock]);

  function revealRange(entry: CachedNote, request: RangeRevealRequest): void {
    const bounded = entry.bounded;
    if (bounded) {
      bounded.rememberSelection({ blockIndex: request.blockIndex, offset: 0 });
      bounded.revealBlock(request.blockIndex);
      installBoundedWindow(entry, true);
    }
    const current = viewRef.current;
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
   * Moves the caret into a thread's anchor and opens it. Resolution runs
   * against the full document, so a thread anchored outside the current
   * bounded window shifts the window into view rather than silently failing.
   */
  const revealThread = useCallback((threadId: string) => {
    const view = viewRef.current;
    const entry = activeEntry();
    if (!view || !entry) return false;
    const document = entry.bounded?.fullDocument() ?? entry.state.doc;
    const location = findAnnotationLocation(document, threadId);
    if (!location) return false;
    const bounded = entry.bounded;
    if (bounded) {
      bounded.rememberSelection({ blockIndex: location.blockIndex, offset: 0 });
      bounded.revealBlock(location.blockIndex);
      installBoundedWindow(entry, true);
    }
    const current = viewRef.current;
    if (!current) return false;
    const inWindow = findAnnotationLocation(current.state.doc, threadId);
    if (!inWindow) return false;
    current.dispatch(
      current.state.tr
        .setSelection(TextSelection.near(current.state.doc.resolve(inWindow.position)))
        .scrollIntoView(),
    );
    current.focus();
    openAnnotationMenuRef.current();
    return true;
  }, []);

  const revealRequestedThread = useCallback(() => {
    const threadId = takePendingThreadReveal(activeIdRef.current);
    if (threadId === null) return;
    revealThread(threadId);
  }, [revealThread]);

  useEffect(() => registerThreadReveal(revealRequestedThread), [revealRequestedThread]);

  /**
   * Walks anchors in document order from the caret. Ordering comes from the
   * full document so the sequence does not change with the bounded window.
   */
  const stepThroughAnnotations = useCallback(
    (direction: 1 | -1) => {
      const view = viewRef.current;
      const entry = activeEntry();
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
    [revealThread],
  );

  const jumpToDocumentEdge = useCallback((edge: DocumentEdge) => {
    const view = viewRef.current;
    if (!view || activeIdRef.current === null) return;
    const entry = activeEntry();
    const bounded = entry?.bounded;
    if (entry && bounded) {
      moveBoundedWindow(
        entry,
        documentEdgeWindowStart(bounded.blockCount(), BOUNDED_BLOCK_LIMIT, edge),
      );
      bounded.rememberSelection(null);
    }
    view.dispatch(
      view.state.tr.setSelection(documentEdgeSelection(view.state.doc, edge)).scrollIntoView(),
    );
    view.focus();
  }, []);
  jumpToDocumentEdgeRef.current = jumpToDocumentEdge;
  const vimEnabled = usesVimMode(settingsDocument);
  useEffect(() => {
    const view = viewRef.current;
    if (view) setVimEnabled(view, vimEnabled);
  }, [vimEnabled]);
  const focusDimParagraphs = editorSettings.focusDimParagraphs;
  const focusDimSeenRef = useRef(focusDimParagraphs);
  useEffect(() => {
    const view = viewRef.current;
    if (focusDimSeenRef.current === focusDimParagraphs || !view) return;
    focusDimSeenRef.current = focusDimParagraphs;
    refreshFocusDim(view);
  }, [focusDimParagraphs]);
  const editorLineNumbers = editorSettings.editorLineNumbers;
  useEffect(() => {
    const view = viewRef.current;
    if (view) refreshLineNumbers(view);
  }, [editorLineNumbers, editorSettings.editorFont, editorSettings.editorLineHeight]);
  const editorShortcuts = useMemo<EditorBoundHandlersFor<NoteEditorShortcutId>>(
    () => ({
      goToDocumentStart: () => jumpToDocumentEdge("start"),
      goToDocumentEnd: () => jumpToDocumentEdge("end"),
      insertLink: {
        run: () => openLinkEditorRef.current(),
        claims: () => linkEditorRangeRef.current() !== null,
      },
      openLink: {
        run: () => openLinkUnderCaretRef.current(),
        claims: () => linkToOpenRef.current() !== null,
      },
      commentOnSelection: {
        run: () => openAnnotationMenuRef.current(),
        claims: () => annotationEditorRangeRef.current() !== null,
      },
      nextAnnotation: () => stepThroughAnnotations(1),
      previousAnnotation: () => stepThroughAnnotations(-1),
      toggleChecklistItem: () => {
        const view = viewRef.current;
        if (view) toggleCheckItemAtSelection(view.state, view.dispatch);
      },
      jumpToLine: toggleJumpToLine,
      toggleDiagramSource: () => {
        const view = viewRef.current;
        if (view) toggleMermaidSource(view.state, view.dispatch, view);
      },
      changeCodeBlockLanguage: {
        run: () => {
          const view = viewRef.current;
          if (view) openCodeBlockLanguageMenu(view);
        },
        claims: () => {
          const view = viewRef.current;
          return view !== null && codeBlockAtSelection(view.state) !== null;
        },
      },
      formatCodeBlock: {
        run: () => {
          const view = viewRef.current;
          if (view) formatCodeBlockAtSelection(view);
        },
        claims: () => {
          const view = viewRef.current;
          return view !== null && codeBlockAtSelection(view.state) !== null;
        },
      },
      insertInlineMath: () => {
        const view = viewRef.current;
        if (view) insertInlineMath(view.state, view.dispatch, view);
      },
      insertMathBlock: () => {
        const view = viewRef.current;
        if (view) insertMathBlock(view.state, view.dispatch, view);
      },
    }),
    [jumpToDocumentEdge, toggleJumpToLine, stepThroughAnnotations],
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
    function openTableMenu(
      currentView: EditorView,
      position: number,
      clientX: number,
      clientY: number,
    ): boolean {
      const block = topLevelBlockAt(currentView.state.doc, position);
      if (!block || block.node.type.name !== "table") return false;
      setBlockMenuPos(block.pos);
      blockMenuTriggerRef.current?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }),
      );
      return true;
    }
    const providedViews = providedNodeViews(store);
    const imageViews = createImageNodeViews(
      store,
      (imageId, clientX, clientY) => {
        setImageMenuImageId(imageId);
        imageMenuTriggerRef.current?.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }),
        );
      },
      {
        rename: (imageId) => imageTouchActionsRef.current?.rename(imageId),
        view: (imageId) => imageTouchActionsRef.current?.view(imageId),
        info: (imageId) => imageTouchActionsRef.current?.info(imageId),
      },
    );
    const view = new EditorView(host, {
      state: createEditorState(emptyDocument(), editorPlugins),
      editable: () => activeIdRef.current !== null,
      attributes: navigator.vendor.startsWith("Apple") ? { "data-native-caret-lingers": "" } : {},
      nodeViews: {
        ...providedViews.nodeViews,
        ...imageViews.nodeViews,
        code_block: (node, view, getPos) => createCodeBlockNodeView(node, view, getPos),
        math_block: (node, view, getPos) =>
          createMathBlockNodeView(node, view, getPos, workspaceMathRendering(store)),
        math_inline: (node, view, getPos) =>
          createMathInlineNodeView(node, view, getPos, workspaceMathRendering(store)),
        diagram: createDiagramNodeView,
        excalidraw: createExcalidrawNodeView(store),
        media: (node, currentView, getPos) =>
          createMediaNodeView(
            store,
            node,
            currentView,
            getPos,
            (src) => {
              openExternalUrl(src).catch((error) => {
                console.error("open external url rejected", error);
              });
            },
            (file, assignedId) => {
              const noteId = activeIdRef.current;
              if (noteId) {
                persistMediaFile(store, noteId, assignedId, file);
              }
            },
          ),
      },
      dispatchTransaction,
      transformPasted: (slice) => withFreshPastedTaskIdentities(slice),
      handleClick(currentView, pos, event) {
        if (!event.metaKey && !event.ctrlKey) return false;
        const href = linkInRange(currentView.state, pos, pos + 1);
        if (!href) return false;
        event.preventDefault();
        openLinkAt(defaultLinkTarget(store.getState().settings), href).catch((error) => {
          console.error("open link rejected", error);
        });
        return true;
      },
      handlePaste(currentView, event) {
        const noteId = activeIdRef.current;
        const files = collectImageFiles(event.clipboardData);
        if (noteId && files.length > 0) {
          event.preventDefault();
          return insertImages(store, currentView, noteId, files, null);
        }
        const videos = collectVideoFiles(event.clipboardData);
        if (noteId && videos.length > 0) {
          event.preventDefault();
          return insertVideos(store, currentView, noteId, videos, null);
        }
        const text = event.clipboardData?.getData("text/plain") ?? "";
        if (linkPastedText(currentView, text)) {
          event.preventDefault();
          return true;
        }
        const html = event.clipboardData?.getData("text/html") ?? "";
        if (pasteMarkdown(currentView, html, text, noteImageIds(store.getState(), noteId))) {
          event.preventDefault();
          return true;
        }
        return false;
      },
      handleDrop(currentView, event, _slice, moved) {
        if (moved) return false;
        const drawings = excalidrawSceneFiles(event.dataTransfer?.files);
        if (drawings.length > 0 && activeIdRef.current) {
          event.preventDefault();
          const dropAt =
            currentView.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
          insertDroppedDrawings(currentView, drawings, dropAt);
          return true;
        }
        const noteId = activeIdRef.current;
        const files = collectImageFiles(event.dataTransfer);
        const videos = collectVideoFiles(event.dataTransfer);
        if (!noteId || (files.length === 0 && videos.length === 0)) return false;
        event.preventDefault();
        const drop = currentView.posAtCoords({ left: event.clientX, top: event.clientY });
        const insertedImages = insertImages(store, currentView, noteId, files, drop?.pos ?? null);
        const insertedVideos = insertVideos(store, currentView, noteId, videos, drop?.pos ?? null);
        return insertedImages || insertedVideos;
      },
      handleKeyDown(currentView, event) {
        const entry = activeEntry();
        const bounded = entry?.bounded;
        const mod = event.metaKey || event.ctrlKey;
        if (
          isTableCommandAvailable(currentView.state) &&
          (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
        ) {
          event.preventDefault();
          const position = currentView.state.selection.from;
          const coords = currentView.coordsAtPos(position);
          return openTableMenu(currentView, position, coords.left, coords.bottom);
        }
        if (toastActionIsAvailable() && mod && event.shiftKey && event.key.toLowerCase() === "z") {
          return true;
        }
        if (entry && bounded && mod && event.key.toLowerCase() === "a") {
          entry.wholeSelected = true;
          currentView.dispatch(
            currentView.state.tr.setSelection(new AllSelection(currentView.state.doc)),
          );
          return true;
        }
        if (entry && bounded && mod && event.key.toLowerCase() === "z") {
          const changed = event.shiftKey ? bounded.redo() : bounded.undo();
          if (changed) {
            rebuildBoundedSearchState(entry);
            installBoundedWindow(entry, true);
            schedulePendingSave();
          }
          return changed;
        }
        if (
          entry &&
          bounded &&
          !mod &&
          !event.altKey &&
          (event.key === "ArrowDown" || event.key === "ArrowUp")
        ) {
          const selection = readSelection(currentView.state, bounded.windowStart());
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
            windowGrowth.flush();
            return false;
          }
          if (atEnd || atStart) {
            moveBoundedWindow(
              entry,
              bounded.windowStart() + (atEnd ? WINDOW_SHIFT : -WINDOW_SHIFT),
            );
            return true;
          }
        }
        if (
          !mod &&
          !event.shiftKey &&
          event.key === "Tab" &&
          menus.get("annotation").open &&
          !menus.get("annotation").composing
        ) {
          const input = annotationMenuHostRef.current?.querySelector(
            ".annotation-menu-composer textarea",
          );
          if (input instanceof HTMLTextAreaElement) {
            event.preventDefault();
            input.focus();
            return true;
          }
        }
        if (
          !mod &&
          !event.shiftKey &&
          event.key === "Tab" &&
          menus.get("link").open &&
          !menus.get("link").editing &&
          !slashMenuRef.current.open
        ) {
          const first = linkMenuHostRef.current?.querySelector("button");
          if (first instanceof HTMLButtonElement) {
            event.preventDefault();
            cancelLinkHoverClose();
            first.focus();
            return true;
          }
        }
        if (
          !mod &&
          !event.shiftKey &&
          event.key === "Tab" &&
          menus.get("bubble").open &&
          !slashMenuRef.current.open
        ) {
          const first = bubbleMenuHostRef.current?.querySelector("button");
          if (first instanceof HTMLButtonElement) {
            event.preventDefault();
            first.focus();
            return true;
          }
        }
        if (!mod && event.key === "Enter") {
          const { selection } = currentView.state;
          if (
            selection instanceof NodeSelection &&
            (openExcalidrawNode(selection.node) || activateProvidedNode(store, selection.node))
          ) {
            return true;
          }
        }
        if (event.key === "Escape" && menus.get("bubble").open) {
          event.preventDefault();
          cancelBubbleMenu(currentView);
          return true;
        }
        const menu = slashMenuRef.current;
        if (!menu.open) return false;
        if (event.key === "Escape") {
          slashDismissedRef.current = true;
          setSlashMenu(closedSlashMenu);
          return true;
        }
        const commands = filterSlashItems(menu.trigger, menu.query);
        if (commands.length === 0) return false;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const direction = event.key === "ArrowDown" ? 1 : -1;
          setSlashMenu((previous) => ({
            ...previous,
            index: (previous.index + direction + commands.length) % commands.length,
          }));
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const command = commands[menu.index % commands.length];
          if (command) runSlashCommand(currentView, command);
          else setSlashMenu(closedSlashMenu);
          return true;
        }
        return false;
      },
    });
    viewRef.current = view;
    const scrollHost = host.closest<HTMLElement>(".editor-scroll");
    scrollHostRef.current = scrollHost;
    scrollTopRef.current = scrollHost?.scrollTop ?? 0;
    function handleScroll() {
      if (scrollHost) scrollTopRef.current = scrollHost.scrollTop;
      if (scrollFrameRef.current !== null) return;
      scrollFrameRef.current = window.requestAnimationFrame(() => {
        scrollFrameRef.current = null;
        settleScroll();
      });
    }
    function settleScroll() {
      closeBubbleMenu();
      menus.set("link", (previous) =>
        previous.open && !previous.editing ? closedLinkMenu : previous,
      );
      dragHandleRef.current?.hide();
      const entry = activeEntry();
      if (!entry?.bounded || !scrollHost) return;
      if (dragHandleRef.current?.isDragging() === true) return;
      entry.scrollTop = scrollHost.scrollTop;
      entry.bounded.rememberViewport(
        captureViewport(view, scrollHost, entry.bounded.windowStart()),
      );
      const target = Math.floor(scrollHost.scrollTop / VIRTUAL_BLOCK_HEIGHT) - WINDOW_SHIFT;
      if (Math.abs(target - entry.bounded.targetStart()) >= WINDOW_SHIFT) {
        moveBoundedWindow(entry, target);
      }
    }
    function handleCompositionStart() {
      composingRef.current = true;
    }
    function handleCompositionEnd() {
      composingRef.current = false;
      const pending = pendingWindowRef.current;
      pendingWindowRef.current = null;
      const entry = activeEntry();
      if (entry && pending !== null) moveBoundedWindow(entry, pending);
      const pendingRemote = pendingRemoteRef.current;
      pendingRemoteRef.current = null;
      const record = pendingRemote ? store.getState().documents.get(pendingRemote) : undefined;
      if (pendingRemote && record) adoptRecord(pendingRemote, record);
    }
    function handleAnnotationMouseOver(event: MouseEvent) {
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLElement>("mark[data-skriuw-annotation]");
      if (!anchor || !view.dom.contains(anchor)) return;
      const threadId = anchor.dataset.skriuwAnnotation ?? "";
      if (!threadId || !store.getState().annotations.has(threadId)) return;
      const range = annotationRanges(view.state).find(
        (candidate) => candidate.threadId === threadId,
      );
      if (!range) return;
      cancelAnnotationHoverClose();
      showAnnotationThread(range, "hover", false);
    }
    function handleAnnotationMouseOut(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLElement>("mark[data-skriuw-annotation]");
      if (!anchor || !view.dom.contains(anchor)) return;
      const next = event.relatedTarget;
      if (next instanceof Node && anchor.contains(next)) return;
      if (next instanceof Node && annotationMenuHostRef.current?.contains(next)) return;
      scheduleAnnotationHoverClose();
    }
    function handleLinkMouseOver(event: MouseEvent) {
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLElement>("a[href]");
      if (!anchor || !view.dom.contains(anchor)) return;
      if (menus.get("link").editing || menus.get("annotation").open) return;
      const range = linkAtPos(view.state, view.posAtDOM(anchor, 0));
      if (!range) return;
      cancelLinkHoverClose();
      const menu = menus.get("link");
      if (menu.open && menu.from === range.from && menu.to === range.to) return;
      showLinkMenu(view, range, "hover");
    }
    function handleLinkMouseOut(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLElement>("a[href]");
      if (!anchor || !view.dom.contains(anchor)) return;
      const next = event.relatedTarget;
      if (next instanceof Node && anchor.contains(next)) return;
      if (next instanceof Node && linkMenuHostRef.current?.contains(next)) return;
      scheduleLinkHoverClose();
    }
    function handleBlur(event: FocusEvent) {
      cancelCaretMenus();
      const focused = event.relatedTarget;
      const intoBubbleMenu =
        focused instanceof HTMLElement && focused.closest(".bubble-menu") !== null;
      if (!intoBubbleMenu) closeBubbleMenu();
      const next = event.relatedTarget;
      if (!(next instanceof HTMLElement) || !next.closest(".link-menu")) {
        menus.set("link", closedLinkMenu);
      }
      const intoAnnotationMenu =
        next instanceof HTMLElement && next.closest(".annotation-menu") !== null;
      if (!intoAnnotationMenu && menus.get("annotation").source !== "hover") {
        menus.set("annotation", closedAnnotationMenu);
      }
    }
    function handleCopy(event: ClipboardEvent) {
      const entry = activeEntry();
      const bounded = entry?.bounded;
      if (!entry?.wholeSelected || !bounded || !event.clipboardData) return;
      const document = bounded.fullDocument();
      event.preventDefault();
      event.clipboardData.setData("text/plain", fullDocumentText(document));
      event.clipboardData.setData("text/html", fullDocumentHtml(document));
    }
    function handleContextMenu(event: MouseEvent) {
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
    if (scrollHost) viewportHeightRef.current = scrollHost.clientHeight;
    const viewportObserver = new ResizeObserver(([entry]) => {
      if (entry) viewportHeightRef.current = entry.contentRect.height;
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
    const unregisterPendingSave = registerPendingWork(() => flushPendingSave());
    return () => {
      // The final save must stay registered until it settles so that a
      // flushPendingWork() issued right after unmount (restore, window close)
      // still waits for it instead of reading a pre-save revision.
      const finalSave = flushPendingSave().catch(reportBackgroundSaveFailure);
      void finalSave.finally(unregisterPendingSave);
      cancelBoundedSearchRefresh();
      cancelBubbleMeasure();
      cancelScrollFrame();
      cancelCaretMenus();
      windowGrowth.cancel();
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
      cancelAnnotationHoverClose();
      cancelLinkHoverClose();
      viewRef.current = null;
      view.destroy();
      providedViews.destroy();
      imageViews.destroy();
    };
  }, []);

  // The gutter owns its own effect so switching the setting attaches or removes
  // it against the live view; remounting the editor to pick the change up would
  // discard the cached note states and the selection.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !blockDragHandle) return;
    const dragHandle = createDragHandle(view, {
      scrollHost: scrollHostRef.current,
      onInsert: (position) => {
        insertBlockAfter(position)(view.state, view.dispatch);
        view.dispatch(view.state.tr.insertText("/"));
        view.focus();
      },
      onMenu: (target: BlockMenuTarget) => {
        setBlockMenuPos(target.pos);
        blockMenuTriggerRef.current?.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, clientX: target.x, clientY: target.y }),
        );
      },
    });
    dragHandleRef.current = dragHandle;
    return () => {
      dragHandleRef.current = null;
      dragHandle.destroy();
    };
  }, [blockDragHandle]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    searchRef.current.resetSearch();
    dismissJumpToLine();
    windowGrowth.cancel();
    if (activeNoteId === null) {
      void flushPendingSave().catch(reportBackgroundSaveFailure);
    } else {
      deferPendingSave();
    }
    const previous = activeEntry();
    const scrollHost = scrollHostRef.current;
    if (scrollFrameRef.current !== null && previous?.bounded && scrollHost) {
      previous.bounded.rememberViewport(
        captureViewport(view, scrollHost, previous.bounded.windowStart()),
      );
    }
    cancelScrollFrame();
    cancelCaretMenus();
    if (previous && boundedSearchTimerRef.current !== null) previous.searchState = null;
    cancelBoundedSearchRefresh();
    if (previous?.bounded && view.hasFocus()) {
      previous.bounded.rememberSelection(readSelection(view.state, previous.bounded.windowStart()));
    }
    if (previous && scrollHost) previous.scrollTop = scrollTopRef.current;
    activeIdRef.current = activeNoteId;
    if (slashMenuRef.current !== closedSlashMenu) setSlashMenu(closedSlashMenu);
    closeBubbleMenu();
    menus.set("link", closedLinkMenu);
    menus.set("annotation", closedAnnotationMenu);
    dragHandleRef.current?.hide();
    if (activeNoteId === null) {
      view.updateState(createEditorState(emptyDocument(), editorPlugins));
      syncBoundedSurface({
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
      view.updateState(createEditorState(emptyDocument(), editorPlugins));
      return;
    }
    let entry = cacheRef.current.get(activeNoteId);
    if (entry) {
      adoptRecord(activeNoteId, record);
      entry = cacheRef.current.get(activeNoteId);
    }
    if (!entry) {
      entry = createCachedNote(
        record,
        preparedDocuments.documentFor(record),
        editorPlugins,
        viewportHeightRef.current,
      );
      cacheRef.current.set(activeNoteId, entry);
      pruneEditorWorkingSet();
    }
    if (entry.bounded) {
      presentBoundedNote(entry, entry.bounded);
    } else {
      view.updateState(entry.state);
      paintIncomingAnnotations(view, entry);
      syncBoundedSurface(entry);
      selectStarterTitle(view, entry);
      restoreScrollTop(entry.scrollTop);
    }
    if (focusOnOpen) view.focus();
    revealRequestedBlock();
  }, [activeNoteId, focusOnOpen, revealRequestedBlock, store]);

  useEffect(
    () =>
      store.subscribe(
        (state) => state.nodes,
        () => {
          const available = store.getState().nodes;
          const sequencer = saveSequencerRef.current!;
          const tracked = new Set([
            ...dirtyNoteIdsRef.current,
            ...sequencer.currentFailures().map(({ noteId }) => noteId),
          ]);
          for (const noteId of tracked) {
            if (available.has(noteId)) continue;
            dirtyNoteIdsRef.current.delete(noteId);
            cancelDeferredSave(noteId);
            sequencer.discard(noteId);
            if (activeIdRef.current === noteId && saveTimerRef.current !== null) {
              window.clearTimeout(saveTimerRef.current);
              saveTimerRef.current = null;
            }
          }
          pruneEditorWorkingSet();
        },
      ),
    [store],
  );

  useEffect(
    () =>
      store.subscribe(
        (state) => state.documents,
        () => {
          const documents = store.getState().documents;
          for (const noteId of cacheRef.current.keys()) {
            const record = documents.get(noteId);
            if (record) adoptRecord(noteId, record);
          }
        },
      ),
    [store],
  );

  const slashItems = slashMenu.open ? filterSlashItems(slashMenu.trigger, slashMenu.query) : [];
  const editorPane = shortcutHost?.closest<HTMLElement>(".editor-pane") ?? null;
  const utilityMode = jumpOpen ? "jump" : search.searchOpen ? "search" : null;

  function runBlockCommand(build: (position: number) => Command): void {
    const view = viewRef.current;
    if (!view || blockMenuPos === null) return;
    build(blockMenuPos)(view.state, view.dispatch);
    view.focus();
  }

  function runTableCommand(entry: TableCommand): void {
    const view = viewRef.current;
    if (!view || blockMenuPos === null) return;
    if (!isTableCommandAvailable(view.state)) {
      const cellPosition = firstTableCellTextPosition(view.state, blockMenuPos);
      if (cellPosition === null) return;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPosition)));
    }
    entry.command(view.state, view.dispatch);
    view.focus();
  }

  function openImageRename(imageId: string): void {
    const view = viewRef.current;
    if (!view) return;
    setImageDialog({
      kind: "rename",
      imageId,
      image: store.getState().images.get(imageId) ?? null,
      alt: readImageAlt(view.state.doc, imageId),
    });
  }

  function renameImage(imageId: string, alt: string): void {
    const view = viewRef.current;
    if (view) renameImageNode(view, imageId, alt);
  }

  function openImageBigger(imageId: string): void {
    const view = viewRef.current;
    const image = store.getState().images.get(imageId);
    if (!view || !image) return;
    setImageDialog({ kind: "bigger", image, alt: readImageAlt(view.state.doc, imageId) });
  }

  function openImageInfo(imageId: string): void {
    const view = viewRef.current;
    const image = store.getState().images.get(imageId);
    if (!view || !image) return;
    setImageDialog({ kind: "info", image, alt: readImageAlt(view.state.doc, imageId) });
  }

  useLayoutEffect(() => {
    imageTouchActionsRef.current = {
      rename: openImageRename,
      view: openImageBigger,
      info: openImageInfo,
    };
  });

  const blockMenuIsTable =
    blockMenuPos !== null && viewRef.current?.state.doc.nodeAt(blockMenuPos)?.type.name === "table";

  return (
    <div className="editor-host">
      {failedSaveNoteIds.size > 0 && (
        <SaveFailureBanner
          message={
            failedSaveNoteIds.size === 1
              ? "Changes couldn’t be saved. Your draft is still here."
              : `Changes in ${failedSaveNoteIds.size} notes couldn’t be saved. Your drafts are still here.`
          }
          onRetry={() => {
            void Promise.all([...failedSaveNoteIds].map((noteId) => saveNow(noteId))).catch(
              reportBackgroundSaveFailure,
            );
          }}
          getSurface={() => viewRef.current?.dom ?? null}
        />
      )}
      {editorPane && activeNoteId !== null
        ? createPortal(
            <DrawingOverlay
              key={activeNoteId}
              store={store}
              noteId={activeNoteId}
              active={annotating}
              getDocument={() => drawingDocumentFor(viewRef.current)}
              onDone={() => closeAnnotateMode(store)}
            />,
            editorPane,
          )
        : null}
      {activeNoteId !== null && utilityMode && editorPane
        ? createPortal(
            <motion.div
              ref={setUtilityOverlayHost}
              initial={false}
              animate={{
                width: utilityMode === "search" ? UTILITY_SEARCH_WIDTH : UTILITY_JUMP_WIDTH,
                height: "auto",
              }}
              transition={UTILITY_MORPH_TRANSITION}
              data-editor-utility-overlay
              data-mode={utilityMode}
              className="@container/editor-search absolute right-3 top-3 z-40 max-w-[calc(100%_-_1.5rem)] origin-top-right overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-[13px] text-foreground shadow-[0_12px_28px_-12px_hsl(var(--scrim)/0.32)]"
            >
              <AnimatePresence initial={false} mode="popLayout">
                <motion.div
                  key={utilityMode}
                  initial={UTILITY_SWAP_INITIAL}
                  animate={UTILITY_SWAP_ENTER}
                  exit={UTILITY_SWAP_EXIT}
                  className="w-full"
                >
                  {utilityMode === "jump" ? (
                    <JumpToLinePanel
                      fieldId={jumpFieldId}
                      inputRef={jumpInputRef}
                      value={jumpValue}
                      onValueChange={setJumpValue}
                      onKeyDown={handleJumpKeyDown}
                      onBlur={() => setJumpOpen(false)}
                      onClose={closeJumpToLine}
                      lineCount={jumpLineCount}
                      placeholder={String(jumpCaretLine)}
                    />
                  ) : (
                    <SearchWidget
                      ref={search.findInputRef}
                      optionHints={search.optionHints}
                      query={search.searchQuery}
                      onQueryChange={search.setSearchQuery}
                      replaceValue={search.replaceValue}
                      onReplaceChange={search.setReplaceValue}
                      showReplace={search.showReplace}
                      onToggleReplace={() => search.setShowReplace((value) => !value)}
                      options={search.searchOptions}
                      onToggleOption={search.toggleSearchOption}
                      current={search.matchInfo.current}
                      total={search.matchInfo.total}
                      regexError={search.regexError}
                      onNext={search.handleNextMatch}
                      onPrevious={search.handlePreviousMatch}
                      onClose={search.closeSearch}
                      onReplaceCurrent={search.handleReplaceCurrent}
                      onReplaceAll={search.handleReplaceAll}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </motion.div>,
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
            "--editor-placeholder": cssStringLiteral(editorSettings.editorPlaceholder),
          } as CSSProperties
        }
      />
      <div ref={afterSpacerRef} className="bounded-editor-spacer" aria-hidden="true" />
      <textarea
        ref={accessibleDocumentRef}
        id="bounded-editor-full-document"
        className="bounded-editor-accessible-document"
        aria-label="Full note text"
        readOnly
        onFocus={() => {
          const entry = activeEntry();
          const document = entry?.bounded?.fullDocument();
          if (document && accessibleDocumentRef.current) {
            accessibleDocumentRef.current.value = fullDocumentText(document);
          }
        }}
        onBlur={() => {
          if (accessibleDocumentRef.current) accessibleDocumentRef.current.value = "";
        }}
      />
      {activeNoteId === null && <div className="editor-empty">Select a note</div>}
      {assistant && (
        <assistant.Host
          store={store}
          enabled={assistantEnabled}
          selectNoteId={selectNoteId}
          getView={getActiveView}
          getNoteId={getActiveNoteId}
          getNoteTarget={getNoteTarget}
        />
      )}
      <ConnectedBubbleMenu
        menus={menus}
        getView={() => viewRef.current}
        onLink={openLinkEditor}
        onComment={openAnnotationMenu}
        onAskAi={assistant && assistantEnabled ? assistant.ask : null}
        onDismiss={closeBubbleMenu}
        onCancel={() => {
          const view = viewRef.current;
          if (view) cancelBubbleMenu(view);
        }}
        containerRef={bubbleMenuHostRef}
      />
      <ConnectedAnnotationMenu
        menus={menus}
        annotations={annotations}
        containerRef={annotationMenuHostRef}
        getView={() => viewRef.current}
        onCreate={(body) => commitNewAnnotation(body)}
        onReply={(body) => {
          const at = Date.now();
          addAnnotationComment(store, menus.get("annotation").threadId, body, at);
        }}
        onEditComment={(commentId, body) =>
          updateAnnotationComment(
            store,
            menus.get("annotation").threadId,
            commentId,
            body,
            Date.now(),
          )
        }
        onDeleteComment={(commentId) =>
          deleteAnnotationComment(store, menus.get("annotation").threadId, commentId)
        }
        onResolve={() =>
          setAnnotationResolved(store, menus.get("annotation").threadId, true, Date.now())
        }
        onReopen={() =>
          setAnnotationResolved(store, menus.get("annotation").threadId, false, Date.now())
        }
        onDelete={() => removeAnnotationThread()}
        onClose={() => menus.set("annotation", closedAnnotationMenu)}
        onHoverStart={cancelAnnotationHoverClose}
        onHoverEnd={scheduleAnnotationHoverClose}
        onInteract={interactWithAnnotationMenu}
      />
      <ConnectedLinkMenu
        menus={menus}
        getView={() => viewRef.current}
        defaultTarget={defaultLinkTarget(settingsDocument)}
        openShortcut={linkHints.openLink}
        onOpen={openLink}
        onClose={() => {
          cancelLinkHoverClose();
          menus.set("link", closedLinkMenu);
        }}
        onEdit={() => {
          cancelLinkHoverClose();
          menus.set("link", (previous) => ({ ...previous, editing: true }));
        }}
        onHoverStart={cancelLinkHoverClose}
        onHoverEnd={scheduleLinkHoverClose}
        containerRef={linkMenuHostRef}
      />
      {slashMenu.open && slashItems.length > 0 && (
        <div
          className={slashMenu.openUp ? "slash-menu is-above" : "slash-menu"}
          role="listbox"
          aria-label={slashMenu.trigger === ":" ? "Insert emoji" : "Insert block"}
          style={{ left: slashMenu.x, top: slashMenu.y }}
        >
          {slashItems.map((command, index) => {
            const selected = index === slashMenu.index % slashItems.length;
            const groupStart = index === 0 || slashItems[index - 1]?.group !== command.group;
            return (
              <div key={command.id}>
                {groupStart && <div className="slash-menu-group">{command.group}</div>}
                <button
                  ref={selected ? attachSlashSelected : undefined}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={selected ? "is-selected" : ""}
                  onMouseMove={() => {
                    if (!selected) setSlashMenu((previous) => ({ ...previous, index }));
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    const view = viewRef.current;
                    if (view) runSlashCommand(view, command);
                    else setSlashMenu(closedSlashMenu);
                  }}
                >
                  <span
                    className={
                      slashMenu.trigger === ":" ? "slash-menu-icon is-emoji" : "slash-menu-icon"
                    }
                    aria-hidden="true"
                  >
                    {command.icon}
                  </span>
                  <span className="slash-menu-text">
                    <span className="slash-menu-label">{command.label}</span>
                    <span className="slash-menu-subtext">{command.subtext}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span
            ref={blockMenuTriggerRef}
            aria-hidden="true"
            className="fixed left-0 top-0 h-0 w-0"
          />
        </ContextMenuTrigger>
        <ContextMenuContent
          className="w-48"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            viewRef.current?.focus();
          }}
        >
          {blockMenuIsTable ? (
            <>
              <ContextMenuSub>
                <ContextMenuSubTrigger>Table</ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-48">
                  {tableCommands.map((entry, index) => (
                    <Fragment key={entry.id}>
                      {index === 3 || index === 6 || index === 7 ? <ContextMenuSeparator /> : null}
                      <ContextMenuItem onSelect={() => runTableCommand(entry)}>
                        {entry.label}
                      </ContextMenuItem>
                    </Fragment>
                  ))}
                </ContextMenuSubContent>
              </ContextMenuSub>
              <ContextMenuSeparator />
            </>
          ) : null}
          <ContextMenuItem className="gap-2" onSelect={() => runBlockCommand(duplicateBlock)}>
            <CopyIcon size={14} />
            Duplicate
          </ContextMenuItem>
          <ContextMenuItem
            className="gap-2"
            onSelect={() => runBlockCommand((position) => moveBlock(position, -1))}
          >
            <ArrowUpIcon size={14} />
            Move up
          </ContextMenuItem>
          <ContextMenuItem
            className="gap-2"
            onSelect={() => runBlockCommand((position) => moveBlock(position, 1))}
          >
            <ArrowDownIcon size={14} />
            Move down
          </ContextMenuItem>
          <ContextMenuItem className="gap-2" onSelect={() => runBlockCommand(deleteBlock)}>
            <Trash2Icon size={14} />
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span
            ref={imageMenuTriggerRef}
            aria-hidden="true"
            className="fixed left-0 top-0 h-0 w-0"
          />
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem
            className="gap-2"
            onSelect={() => imageMenuImageId && openImageRename(imageMenuImageId)}
          >
            <PencilIcon size={14} />
            Edit name and alt text
          </ContextMenuItem>
          <ContextMenuItem
            className="gap-2"
            onSelect={() => imageMenuImageId && openImageBigger(imageMenuImageId)}
          >
            <ZoomInIcon size={14} />
            View bigger
          </ContextMenuItem>
          <ContextMenuItem
            className="gap-2"
            onSelect={() => imageMenuImageId && openImageInfo(imageMenuImageId)}
          >
            <InfoIcon size={14} />
            View info
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {imageDialog && ImageDialogs && (
        <ImageDialogs
          store={store}
          dialog={imageDialog}
          renameImage={renameImage}
          onClose={() => setImageDialog(null)}
        />
      )}
      {mediaLibraryKind !== null && (
        <MediaLibraryPicker
          open
          kind={mediaLibraryKind}
          onOpenChange={(open) => {
            if (!open) setMediaLibraryKind(null);
          }}
          metadata={store.getState().mediaMetadata}
          onSelect={selectLibraryMedia}
          onUpload={uploadLibraryMedia}
          onUseUrl={mediaLibraryKind === "video" ? insertVideoUrl : undefined}
        />
      )}
    </div>
  );
}
