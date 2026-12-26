import { useT } from "@/shared/i18n/use-t";
import { UpdatePill } from "@/features/updates/update-pill";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { BrowserStorageNotice } from "@/shell/browser-storage-notice";
import { AccountMenu } from "@/shell/account";
import { readRailLabels, writeRailLabels } from "@/shell/rail";
import { PrimaryRail } from "@/shell/primary-rail";
import { RouteAnnouncer } from "@/shell/route-announcer";
import type { SectionId } from "@/features/settings-dialog/sections";
import { Sidebar } from "@/features/sidebar/sidebar";
import { CommandPaletteHost } from "@/app/command-palette-host";
import { EditorPanes } from "@/shell/editor-panes";
import { NoteBreadcrumbs, NoteNavigationButtons, WindowControls } from "@/shell/title-bar";
import { toolbarIconButtonClass } from "@/shared/ui/toolbar-button";
import { openEditorSearch } from "@/features/editor/search-controller";
import { MetadataPanel } from "@/features/note-chrome/metadata-panel";
import { SettingsDialog } from "@/features/settings-dialog/settings-dialog";

import { ShortcutHelpOverlay } from "@/commands/shortcut-help-overlay";
import { TrashView } from "@/features/trash/trash-view";
import { activateReference, EntityView } from "@/features/references/shell";
import { TasksView } from "@/features/tasks/tasks-view";
import { DatabaseView } from "@/features/database/database-view";
import { MediaLibraryView } from "@/features/media/media-library-view";
import { HistoryView } from "@/features/history/history-view";
import { JournalView } from "@/features/journal/journal-view";
import { CalendarView } from "@/features/calendar/calendar-view";
import { CalendarSidebar } from "@/features/calendar/calendar-sidebar";
import { canonicalCalendarHash } from "@skriuw/renderer-core/calendar/route";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import { calendarLastView, showsCalendar } from "@/features/settings/settings-model";
import {
  FOCUS_GRID_TEMPLATE,
  METADATA_RESIZE_BOUNDS,
  RAIL_WIDE_WIDTH,
  RAIL_WIDTH,
  PanelResizeHandle,
  panelGridTemplate,
  panelTracksWith,
  SIDEBAR_RESIZE_BOUNDS,
  readMetadataWidth,
  readSidebarWidth,
  writeMetadataWidth,
  writeSidebarWidth,
  type PanelTracks,
} from "@/shell/panels";
import { TemplatePickerHost } from "@/features/templates/picker";
import { LockDialogHost } from "@/features/lock/lock-dialogs";
import { NoteShareHost } from "@/features/sharing/share-dialog";
import { TransferDialogs } from "@/features/transfer/transfer-dialogs";
import { WorkspaceShortcuts } from "@/commands/workspace-shortcuts";
import { useShortcutHints } from "@/commands/hints";
import { replaceRouteHash, useAppRoute, useRouteFocus } from "@/shared/routing/app-route";
import {
  CloudSignInDrawer,
  GraphView,
  JournalAutoTitles,
  AiChatHost,
  RemoteSourceRefresher,
  ModelSwitcherHost,
  PromptPlaygroundView,
} from "@/app/lazy-surfaces";
import { AppProviders } from "@/app/providers";
import { useSignIn } from "@/app/use-sign-in";
import { useWorkspaceServices } from "@/app/use-workspace-services";
import { appRouteHash, routeHasSidebar } from "@skriuw/renderer-core/route/app-route";
import { createCommandRegistry, registryShortcutActions } from "@/commands/registry";
import type { CommandUiState } from "@/commands/registry";
import { createAppCommands } from "./app-commands";
import { PanelLeftIcon } from "@/shared/icons/static";
import { AppIcon } from "@/shared/icons/app-icon";
import {
  FocusModeReveal,
  focusModeActive,
  readFocusMode,
  writeFocusMode,
} from "@/shell/focus-mode";
import { FirstRunPath } from "@/features/onboarding/first-run-path";
import { OnScreenKeyboard } from "@/features/on-screen-keyboard/on-screen-keyboard";
import { readKeyboardOpen, writeKeyboardOpen } from "@/features/on-screen-keyboard/preferences";
import {
  InstallBanner,
  MobileSheet,
  TabBar,
  activationClosesSidebar,
  compactPanelPolicy,
  edgeSwipeOpens,
  shellMode,
} from "@/shell/compact";
import { swipeAxis, swipeEdgeAt, type SwipeStart } from "@/shared/touch/swipe";
import { haptic } from "@/shared/touch/haptics";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import { COMPACT_VIEWPORT_QUERY } from "@/shared/viewport/queries";
import { ToastHost } from "@/shared/ui/toast";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { selectShowToasts } from "@/features/settings/selectors";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { startCalendarReminders } from "@/features/calendar/reminders";
import { startTaskReminders } from "@/features/tasks/reminders";
import { AiOptInGate, selectAiEnabled } from "@/features/ai/opt-in-gate";
import { registerDictationSettingsOpener } from "@/features/ai/voice-dictation";

type Props = {
  store: RendererStore;
};

function selectActiveNoteId(state: RendererState): string | null {
  return state.activeNoteId;
}

type DatabaseRouteProps = Props & {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
};

/**
 * The database route, keyed by its folder so switching folders starts a fresh
 * view. Opening a note from the sidebar leaves the board for that note.
 */
function DatabaseRoute({ store, sidebarOpen, onToggleSidebar }: DatabaseRouteProps) {
  const t = useT();
  const folderId = useRouteFocus();
  const toggleHint = useShortcutHints(store, DATABASE_SHORTCUT_IDS).toggleSidebar;
  useEffect(
    () =>
      store.subscribe(selectActiveNoteId, () => {
        if (store.getState().activeNoteId !== null) window.location.hash = appRouteHash("notes");
      }),
    [store],
  );
  return (
    <DatabaseView
      key={folderId ?? ""}
      store={store}
      folderId={folderId}
      windowControls={<WindowControls className="absolute right-0 top-0" />}
      sidebarToggle={
        <Tooltip label={t("shell.toggleSidebar")} side="bottom" shortcut={toggleHint}>
          <button
            type="button"
            onClick={onToggleSidebar}
            className={toolbarIconButtonClass}
            aria-label={t("shell.toggleSidebar")}
            aria-expanded={sidebarOpen}
          >
            <PanelLeftIcon size={16} />
          </button>
        </Tooltip>
      }
    />
  );
}

const DATABASE_SHORTCUT_IDS = ["toggleSidebar"] as const;

function selectShowsCalendar(state: RendererState): boolean {
  return showsCalendar(state.settings);
}

function selectHasActiveNote(state: RendererState): boolean {
  return state.activeNoteId !== null;
}

const TOOLBAR_SHORTCUT_IDS = [
  "openSettings",
  "toggleSidebar",
  "toggleMetadata",
  "previousNote",
  "nextNote",
  "findInNote",
  "toggleCommandPalette",
  "toggleFocusMode",
] as const;

function WorkspaceShell({ store }: Props) {
  const t = useT();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SectionId>("appearance");
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [metadataOpen, setMetadataOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [metadataWidth, setMetadataWidth] = useState(readMetadataWidth);
  const [metadataResizing, setMetadataResizing] = useState(false);
  const [tracksAnimated, setTracksAnimated] = useState(true);
  const [focusMode, setFocusMode] = useState(readFocusMode);
  const [keyboardOpen, setKeyboardOpen] = useState(readKeyboardOpen);
  const [railLabels, setRailLabels] = useState(readRailLabels);
  const railWidth = railLabels ? RAIL_WIDE_WIDTH : RAIL_WIDTH;
  const panelResizing = sidebarResizing || metadataResizing;
  const settling = !panelResizing && tracksAnimated;
  const route = useAppRoute();
  const compact = useMediaQuery(COMPACT_VIEWPORT_QUERY);
  const mode = shellMode(compact);
  const focusActive = focusModeActive(focusMode, route);
  const focusActiveRef = useRef(focusActive);
  focusActiveRef.current = focusActive;
  const shownSidebarOpen = sidebarOpen && !focusActive;
  const shownMetadataOpen = metadataOpen && !focusActive;
  const hasActiveNote = useRendererSelector(store, selectHasActiveNote);
  const fullPanelsRef = useRef({ sidebarOpen: true, metadataOpen: true });
  const seenNoteRef = useRef(store.getState().activeNoteId);
  const swipeRef = useRef<SwipeStart | null>(null);
  const showToasts = useRendererSelector(store, selectShowToasts);
  const aiEnabled = useRendererSelector(store, selectAiEnabled);
  const calendarPreview = useRendererSelector(store, selectShowsCalendar);
  useLayoutEffect(() => {
    function canonicalize(): void {
      const next = canonicalCalendarHash(
        window.location.hash,
        calendarPreview,
        todayKey(),
        calendarLastView(store.getState().settings),
      );
      if (next !== null) replaceRouteHash(next);
    }
    canonicalize();
    window.addEventListener("hashchange", canonicalize);
    return () => window.removeEventListener("hashchange", canonicalize);
  }, [calendarPreview, store]);
  const shortcutHints = useShortcutHints(store, TOOLBAR_SHORTCUT_IDS);
  const ui: CommandUiState = {
    route,
    sidebarOpen: shownSidebarOpen,
    metadataOpen: shownMetadataOpen,
    settingsOpen,
    compact: mode === "compact",
  };
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const panelsRef = useRef({ sidebarOpen, metadataOpen });
  panelsRef.current = { sidebarOpen, metadataOpen };
  // Entering compact parks the desktop panel choices and applies the phone
  // policy; leaving it restores them, so a rotated tablet lands where it was.
  useEffect(() => {
    if (mode === "compact") {
      fullPanelsRef.current = { ...panelsRef.current };
      const policy = compactPanelPolicy(store.getState().activeNoteId !== null);
      setTracksAnimated(false);
      setSidebarOpen(policy.sidebarOpen);
      setMetadataOpen(policy.metadataOpen);
      return;
    }
    setTracksAnimated(false);
    setSidebarOpen(fullPanelsRef.current.sidebarOpen);
    setMetadataOpen(fullPanelsRef.current.metadataOpen);
  }, [mode, store]);
  // Picking a note from the overlaying tree is the end of that errand: the
  // sheet gets out of the way so the note is readable without a second tap.
  useEffect(
    () =>
      store.subscribe(selectActiveNoteId, () => {
        const previous = seenNoteRef.current;
        const next = store.getState().activeNoteId;
        seenNoteRef.current = next;
        if (activationClosesSidebar(mode, uiRef.current.sidebarOpen, previous, next)) {
          setSidebarOpen(false);
        }
      }),
    [mode, store],
  );
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const changeFocusMode = useCallback((enabled: boolean) => {
    setTracksAnimated(true);
    setFocusMode(enabled);
    writeFocusMode(enabled);
  }, []);
  const toggleFocusMode = useCallback(() => {
    changeFocusMode(!focusActiveRef.current);
  }, [changeFocusMode]);
  const exitFocusMode = useCallback(() => changeFocusMode(false), [changeFocusMode]);
  const changeKeyboardOpen = useCallback((open: boolean) => {
    setKeyboardOpen(open);
    writeKeyboardOpen(open);
  }, []);
  const keyboardOpenRef = useRef(keyboardOpen);
  keyboardOpenRef.current = keyboardOpen;
  const toggleOnScreenKeyboard = useCallback(
    () => changeKeyboardOpen(!keyboardOpenRef.current),
    [changeKeyboardOpen],
  );
  const closeOnScreenKeyboard = useCallback(() => changeKeyboardOpen(false), [changeKeyboardOpen]);
  useEffect(() => {
    if (route !== "notes" && focusMode) {
      changeFocusMode(false);
    }
  }, [changeFocusMode, focusMode, route]);
  const toggleSidebar = useCallback(
    (animated: boolean) => {
      setTracksAnimated(animated);
      if (focusActiveRef.current) {
        changeFocusMode(false);
        setSidebarOpen(true);
        return;
      }
      setSidebarOpen((current) => !current);
    },
    [changeFocusMode],
  );
  const toggleMetadata = useCallback(
    (animated: boolean) => {
      setTracksAnimated(animated);
      if (focusActiveRef.current) {
        changeFocusMode(false);
        setMetadataOpen(true);
        return;
      }
      setMetadataOpen((current) => !current);
    },
    [changeFocusMode],
  );
  const toggleRailLabels = useCallback(() => {
    setTracksAnimated(true);
    setRailLabels((current) => {
      writeRailLabels(!current);
      return !current;
    });
  }, []);
  const openSettingsAt = useCallback((section: SectionId) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);
  const openAiSettings = useCallback(() => openSettingsAt("ai"), [openSettingsAt]);
  useEffect(
    () => registerDictationSettingsOpener(() => openSettingsAt("dictation")),
    [openSettingsAt],
  );
  const { signInOpen, signInMounted, openSignIn, onSignInOpenChange } = useSignIn(
    store,
    setSettingsOpen,
    settingsOpen || paletteOpen || shortcutHelpOpen,
  );
  useWorkspaceServices({
    store,
    route,
    aiEnabled,
    launcherOpen: settingsOpen || paletteOpen,
    openAiSettings,
  });
  const registry = useMemo(
    () =>
      createCommandRegistry(
        createAppCommands(
          store,
          {
            togglePalette: () => setPaletteOpen((current) => !current),
            openSettings: () => setSettingsOpen((current) => !current),
            openSettingsAt,
            openSignIn: () => openSignIn(false),
            showShortcutHelp: () => setShortcutHelpOpen((current) => !current),
            toggleSidebar: () => toggleSidebar(false),
            toggleRailLabels,
            openSidebar: () => {
              setTracksAnimated(false);
              setSidebarOpen(true);
            },
            toggleMetadata: () => toggleMetadata(false),
            toggleFocusMode,
            toggleOnScreenKeyboard,
            navigate: (target) => {
              window.location.hash = appRouteHash(target);
            },
          },
          aiEnabled,
        ),
      ),
    [
      aiEnabled,
      openSettingsAt,
      openSignIn,
      store,
      t,
      toggleFocusMode,
      toggleMetadata,
      toggleOnScreenKeyboard,
      toggleRailLabels,
      toggleSidebar,
    ],
  );
  const shortcutActions = useMemo(
    () =>
      registryShortcutActions(
        registry,
        () => store.getState(),
        () => uiRef.current,
      ),
    [registry, store],
  );
  const runCommand = useCallback(
    (commandId: string) => {
      registry.run(commandId, store.getState(), uiRef.current);
    },
    [registry, store],
  );
  const commandEnabled = useCallback(
    (commandId: string) => registry.isEnabled(commandId, store.getState(), uiRef.current),
    [registry, store],
  );
  const tracks: PanelTracks = {
    sidebarOpen,
    metadataOpen,
    sidebarWidth,
    metadataWidth,
  };
  const gridTemplateColumns = focusActive
    ? FOCUS_GRID_TEMPLATE
    : panelGridTemplate(route, sidebarOpen, metadataOpen, sidebarWidth, metadataWidth, railWidth);
  const tracksRef = useRef<HTMLDivElement>(null);
  const sidebarPaneRef = useRef<HTMLDivElement>(null);
  const metadataPaneRef = useRef<HTMLDivElement>(null);
  const settledRef = useRef(tracks);
  settledRef.current = tracks;

  /**
   * Drags repaint through direct writes to the grid container and the dragged
   * pane. Both properties are non-inherited, so the browser only restyles those
   * two elements — and React does no work at all until the pointer is released.
   */
  const previewPanel = useCallback(
    (panel: "sidebar" | "metadata", width: number, collapsed: boolean) => {
      const next = panelTracksWith(settledRef.current, panel, width, collapsed);
      const container = tracksRef.current;
      if (container) {
        container.style.gridTemplateColumns = panelGridTemplate(
          route,
          next.sidebarOpen,
          next.metadataOpen,
          next.sidebarWidth,
          next.metadataWidth,
          railWidth,
        );
      }
      const pane = panel === "sidebar" ? sidebarPaneRef.current : metadataPaneRef.current;
      if (pane) {
        pane.style.width = `${width}px`;
      }
    },
    [railWidth, route],
  );
  const previewSidebar = useCallback(
    (width: number, collapsed: boolean) => previewPanel("sidebar", width, collapsed),
    [previewPanel],
  );
  const previewMetadata = useCallback(
    (width: number, collapsed: boolean) => previewPanel("metadata", width, collapsed),
    [previewPanel],
  );
  const resizeSidebar = useCallback((width: number) => {
    setSidebarWidth(width);
    writeSidebarWidth(width);
  }, []);
  const collapseSidebar = useCallback((animated: boolean) => {
    setTracksAnimated(animated);
    setSidebarOpen(false);
  }, []);
  const expandSidebar = useCallback((animated: boolean) => {
    setTracksAnimated(animated);
    setSidebarOpen(true);
  }, []);
  const resizeMetadata = useCallback((width: number) => {
    setMetadataWidth(width);
    writeMetadataWidth(width);
  }, []);
  const collapseMetadata = useCallback((animated: boolean) => {
    setTracksAnimated(animated);
    setMetadataOpen(false);
  }, []);
  const expandMetadata = useCallback((animated: boolean) => {
    setTracksAnimated(animated);
    setMetadataOpen(true);
  }, []);
  const sidebarSheetOpen = mode === "compact" && shownSidebarOpen && routeHasSidebar(route);
  const metadataSheetOpen = mode === "compact" && shownMetadataOpen && route === "notes";
  const sheetOpen = sidebarSheetOpen || metadataSheetOpen;

  // The edge strips carry `touch-action: none`, so a touch that starts on one
  // keeps delivering pointer events instead of being claimed as a pan.
  function onShellPointerDown(event: React.PointerEvent): void {
    if (event.pointerType !== "touch") {
      swipeRef.current = null;
      return;
    }
    const edge = swipeEdgeAt(event.clientX, window.innerWidth);
    swipeRef.current = edge === null ? null : { x: event.clientX, y: event.clientY, edge };
    if (edge !== null) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function onShellPointerMove(event: React.PointerEvent): void {
    const start = swipeRef.current;
    if (!start) {
      return;
    }
    const axis = swipeAxis(start, event.clientX, event.clientY);
    if (axis === "y") {
      swipeRef.current = null;
      return;
    }
    const opens = edgeSwipeOpens(start, event.clientX, routeHasSidebar(route), route === "notes");
    if (opens === null) {
      return;
    }
    swipeRef.current = null;
    haptic("select");
    setTracksAnimated(true);
    if (opens === "sidebar") {
      setSidebarOpen(true);
    } else {
      setMetadataOpen(true);
    }
  }

  function onShellPointerEnd(): void {
    swipeRef.current = null;
  }

  const sidebarContent = (
    <>
      <div className="h-full" hidden={route !== "notes" && route !== "database"}>
        <Sidebar store={store} onOpenCommandPalette={openPalette} />
      </div>
      {route === "calendar" && <CalendarSidebar store={store} />}
    </>
  );
  const accountMenuProps = {
    store,
    settingsOpen,
    onOpenSettings: openSettingsAt,
    onShowShortcutHelp: () => setShortcutHelpOpen(true),
    onRunCommand: runCommand,
    isCommandEnabled: commandEnabled,
    onRequestSignIn: () => openSignIn(false),
  };
  return (
    <>
      <RouteAnnouncer route={route} />
      <div
        ref={tracksRef}
        className={`relative grid h-full grid-rows-[minmax(0,1fr)]${
          mode === "compact" ? " shell-compact" : ""
        }${focusActive ? " shell-focus-mode" : ""}`}
        style={mode === "compact" ? undefined : { gridTemplateColumns }}
        inert={sheetOpen}
      >
        {mode === "full" && (
          <PrimaryRail
            store={store}
            route={route}
            wide={railLabels}
            hidden={focusActive}
            settling={settling}
            settingsOpen={settingsOpen}
            onOpenSettings={() => setSettingsOpen(true)}
            onToggleLabels={toggleRailLabels}
            accountMenu={<AccountMenu {...accountMenuProps} signedOutSettings={false} />}
          />
        )}
        {mode === "full" && !focusActive && routeHasSidebar(route) ? (
          <PanelResizeHandle
            side="left"
            label={t("shell.resizeSidebar")}
            bounds={SIDEBAR_RESIZE_BOUNDS}
            width={sidebarWidth}
            collapsed={!sidebarOpen}
            offsetBase={railWidth}
            onPreview={previewSidebar}
            onResize={resizeSidebar}
            onCollapse={collapseSidebar}
            onExpand={expandSidebar}
            onDragChange={setSidebarResizing}
          />
        ) : null}
        {mode === "full" && !focusActive && route === "notes" ? (
          <PanelResizeHandle
            side="right"
            label={t("shell.resizeMetadata")}
            bounds={METADATA_RESIZE_BOUNDS}
            width={metadataWidth}
            collapsed={!metadataOpen}
            offsetBase={0}
            onPreview={previewMetadata}
            onResize={resizeMetadata}
            onCollapse={collapseMetadata}
            onExpand={expandMetadata}
            onDragChange={setMetadataResizing}
          />
        ) : null}
        {mode === "full" && (
          <div
            className={`sidebar-pane-slide col-[2] min-h-0 min-w-0 overflow-hidden${
              shownSidebarOpen ? "" : " sidebar-pane-collapsed"
            }${settling ? " sidebar-pane-settling" : ""}`}
            aria-hidden={!shownSidebarOpen}
            inert={!shownSidebarOpen}
            hidden={!routeHasSidebar(route)}
          >
            <div
              ref={sidebarPaneRef}
              className="sidebar-pane-body h-full"
              style={{ width: sidebarWidth }}
            >
              {sidebarContent}
            </div>
          </div>
        )}
        <div className="contents" hidden={route !== "notes"}>
          <main className="col-[3] flex min-h-0 min-w-0 flex-col overflow-hidden">
            <div
              data-tauri-drag-region
              hidden={focusActive}
              className={`grid h-11 items-center border-b border-sidebar-border bg-sidebar px-3 text-sidebar-foreground ${
                mode === "compact"
                  ? "grid-cols-[auto_minmax(0,1fr)_auto] px-1"
                  : "grid-cols-[1fr_minmax(0,auto)_1fr]"
              }`}
            >
              <div data-tauri-drag-region className="flex min-w-0 items-center gap-1">
                <Tooltip
                  label={t("shell.toggleSidebar")}
                  side="bottom"
                  shortcut={shortcutHints.toggleSidebar}
                >
                  <button
                    type="button"
                    onClick={() => toggleSidebar(true)}
                    className={toolbarIconButtonClass}
                    aria-label={t("shell.toggleSidebar")}
                    aria-expanded={sidebarOpen}
                  >
                    <AppIcon name="toggle-sidebar" size={16} />
                  </button>
                </Tooltip>
                {mode === "compact" && (
                  <Tooltip
                    label={t("shell.search")}
                    side="bottom"
                    shortcut={shortcutHints.toggleCommandPalette}
                  >
                    <button
                      type="button"
                      onClick={openPalette}
                      className={toolbarIconButtonClass}
                      aria-label={t("shell.search")}
                    >
                      <AppIcon name="search" size={16} />
                    </button>
                  </Tooltip>
                )}
                {mode === "full" && (
                  <NoteNavigationButtons
                    store={store}
                    previousHint={shortcutHints.previousNote}
                    nextHint={shortcutHints.nextNote}
                  />
                )}
              </div>
              <div data-tauri-drag-region className="flex min-w-0 justify-center px-2">
                <NoteBreadcrumbs store={store} titleOnly={mode === "compact"} />
              </div>
              <div
                data-tauri-drag-region
                className="flex min-w-0 items-center justify-end gap-1 has-[[data-update-pill]]:min-w-max"
              >
                <Tooltip
                  label={t("shell.findInNote")}
                  side="bottom"
                  shortcut={shortcutHints.findInNote}
                >
                  <button
                    type="button"
                    onClick={openEditorSearch}
                    disabled={!hasActiveNote}
                    className={toolbarIconButtonClass}
                    aria-label={t("shell.findInNote")}
                  >
                    <AppIcon name="find-in-note" size={16} />
                  </button>
                </Tooltip>
                <Tooltip
                  label={t("shell.toggleMetadata")}
                  side="bottom"
                  shortcut={shortcutHints.toggleMetadata}
                >
                  <button
                    type="button"
                    onClick={() => toggleMetadata(true)}
                    className={toolbarIconButtonClass}
                    aria-label={t("shell.toggleMetadata")}
                    aria-expanded={metadataOpen}
                  >
                    <AppIcon name="toggle-metadata" size={16} />
                  </button>
                </Tooltip>
                <UpdatePill />
                {!metadataOpen && <WindowControls className="-mr-3" />}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <EditorPanes store={store} />
            </div>
            <BrowserStorageNotice onSignIn={() => openSignIn(false)} />
          </main>
          {mode === "full" && (
            <div
              className={`col-[4] min-h-0 min-w-0 overflow-hidden${
                shownMetadataOpen ? "" : " sidebar-pane-collapsed"
              }${settling ? " sidebar-pane-settling" : ""}`}
              aria-hidden={!shownMetadataOpen}
              inert={!shownMetadataOpen}
            >
              {shownMetadataOpen ? (
                <div
                  ref={metadataPaneRef}
                  className="flex h-full flex-col"
                  style={{ width: metadataWidth }}
                >
                  {hasTauriRuntime() && (
                    <div
                      data-tauri-drag-region
                      className="flex h-11 shrink-0 items-center justify-end border-b border-l border-sidebar-border bg-sidebar"
                    >
                      <WindowControls />
                    </div>
                  )}
                  <div className="min-h-0 flex-1">
                    <MetadataPanel store={store} />
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
        {route === "history" && <HistoryView store={store} />}
        {route === "journal" && (
          <JournalView
            store={store}
            onOpenCommandPalette={mode === "compact" ? openPalette : undefined}
          />
        )}
        {route === "calendar" && (
          <CalendarView
            store={store}
            compact={mode === "compact"}
            sidebarOpen={shownSidebarOpen}
            onToggleSidebar={() => toggleSidebar(true)}
            onOpenCommandPalette={mode === "compact" ? openPalette : undefined}
          />
        )}
        {route === "tasks" && <TasksView store={store} />}
        {route === "database" && (
          <DatabaseRoute
            store={store}
            sidebarOpen={shownSidebarOpen}
            onToggleSidebar={() => toggleSidebar(true)}
          />
        )}
        {route === "trash" && <TrashView store={store} />}
        {route === "media" && <MediaLibraryView store={store} />}
        {route === "graph" && (
          <Suspense fallback={null}>
            <GraphView store={store} />
          </Suspense>
        )}
        {route === "prompt-playground" && (
          <AiOptInGate store={store}>
            {(signal) => (
              <Suspense fallback={null}>
                <PromptPlaygroundView store={store} signal={signal} />
              </Suspense>
            )}
          </AiOptInGate>
        )}
        {route === "tags" && <EntityView store={store} kind="tag" />}
        {route === "people" && <EntityView store={store} kind="person" />}
        {!focusActive && <InstallBanner compact={mode === "compact"} />}
        {mode === "compact" && !focusActive && (
          <TabBar
            route={route}
            calendar={calendarPreview}
            account={<AccountMenu {...accountMenuProps} />}
          />
        )}
        {mode === "compact" && !focusActive && routeHasSidebar(route) && (
          <div
            className="shell-edge-left absolute top-11 bottom-14 left-0 z-30 w-5 touch-none"
            aria-hidden="true"
            onPointerDown={onShellPointerDown}
            onPointerMove={onShellPointerMove}
            onPointerUp={onShellPointerEnd}
            onPointerCancel={onShellPointerEnd}
          />
        )}
        {mode === "compact" && !focusActive && route === "notes" && (
          <div
            className="absolute top-11 bottom-14 right-0 z-30 w-5 touch-none"
            aria-hidden="true"
            onPointerDown={onShellPointerDown}
            onPointerMove={onShellPointerMove}
            onPointerUp={onShellPointerEnd}
            onPointerCancel={onShellPointerEnd}
          />
        )}
        <FocusModeReveal
          store={store}
          active={focusActive}
          shortcut={shortcutHints.toggleFocusMode}
          onExit={exitFocusMode}
        />
      </div>
      {mode === "compact" && (
        <MobileSheet
          side="left"
          open={sidebarSheetOpen}
          label={route === "calendar" ? t("navigation.calendar") : t("navigation.notes")}
          onClose={() => setSidebarOpen(false)}
        >
          {sidebarContent}
        </MobileSheet>
      )}
      {mode === "compact" && (
        <MobileSheet
          side="right"
          open={metadataSheetOpen}
          label={t("shell.noteDetails")}
          onClose={() => setMetadataOpen(false)}
        >
          <MetadataPanel store={store} />
        </MobileSheet>
      )}
      <CommandPaletteHost
        store={store}
        registry={registry}
        ui={ui}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
      />
      <SettingsDialog
        store={store}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onRequestSignIn={() => openSignIn(true)}
        section={settingsSection}
        onSectionChange={setSettingsSection}
      />
      {signInMounted ? (
        <Suspense fallback={null}>
          <CloudSignInDrawer open={signInOpen} onOpenChange={onSignInOpenChange} />
        </Suspense>
      ) : null}
      <ShortcutHelpOverlay
        store={store}
        open={shortcutHelpOpen}
        onOpenChange={setShortcutHelpOpen}
      />
      {keyboardOpen && mode !== "compact" && <OnScreenKeyboard onClose={closeOnScreenKeyboard} />}
      {route === "notes" && !focusActive && <FirstRunPath store={store} />}
      <ToastHost visible={showToasts} />
      <TemplatePickerHost store={store} />
      <LockDialogHost store={store} />
      <NoteShareHost store={store} onRequestSignIn={() => openSignIn(false)} />
      <AiOptInGate store={store}>
        {(signal) => (
          <Suspense fallback={null}>
            <ModelSwitcherHost store={store} openAiSettings={openAiSettings} />
            <JournalAutoTitles store={store} signal={signal} />
            <RemoteSourceRefresher store={store} signal={signal} />
            <AiChatHost
              store={store}
              signal={signal}
              onOpenNote={(noteId) => activateReference(store, "note", noteId)}
            />
          </Suspense>
        )}
      </AiOptInGate>
      <TransferDialogs />
      <WorkspaceShortcuts
        store={store}
        route={route}
        suspended={settingsOpen || shortcutHelpOpen}
        activeWhileSuspended={settingsOpen ? "openSettings" : undefined}
        actions={shortcutActions}
      />
    </>
  );
}

export function App({ store }: Props) {
  useEffect(() => startCalendarReminders(store), [store]);
  useEffect(() => startTaskReminders(store), [store]);
  return (
    <AppProviders store={store}>
      <WorkspaceShell store={store} />
    </AppProviders>
  );
}
