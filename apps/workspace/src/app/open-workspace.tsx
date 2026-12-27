import { t } from "@/shared/i18n/translate";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { App } from "@/app";
import { preloadRouteSurfaces } from "@/app/lazy-surfaces";
import { listenForExpiredSession } from "@/app/auth-startup";
import { announcePersistenceRisk } from "@/app/browser-startup";
import { listenForHistory } from "@/app/history-startup";
import { listenForSyncChanges } from "@/app/sync-startup";
import { bindDesktopWindowClose, bindUiPersistence } from "@/app/ui-persistence";
import { loadWorkspaceStore } from "@/app/workspace-bootstrap";
import { currentSessionToken } from "@/features/auth/session";
import {
  applyLaunchCapture,
  parseLaunchCapture,
  stripLaunchCapture,
} from "@/features/capture/launch-capture";
import { bindLockSession } from "@/features/lock/lock";
import { seedRelationshipFixture } from "@/features/onboarding/debug-seed";
import { bindStarterReclaim } from "@/features/onboarding/reclaim";
import { seedStarterWorkspace } from "@/features/onboarding/seed";
import { rendersRawEditor } from "@/features/editor/editor-mode";
import { isReadableDocument } from "@/features/editor/schema";
import { preloadRawMarkdownEditor } from "@/features/editor/raw-markdown-editor-loader";
import { resolveAppRoute } from "@skriuw/renderer-core/route/app-route";
import { bindSettingsToRoot } from "@/features/settings/apply-settings";
import { bindLanguage } from "@/features/settings/bind-language";
import { projectSettings } from "@/features/settings/settings-model";
import { bindOpenedFiles } from "@/features/transfer/opened-files";
import { bindQuickAddTasks } from "@/features/capture/quick-add";
import { installEditorExtensions } from "@/app/editor-extensions";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { showToast } from "@/shared/ui/toast";
import { bindThemeColor } from "@/shell/theme-color";
import { rejectUnreadableCommits } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";

rejectUnreadableCommits(isReadableDocument);

async function seedWorkspace(store: RendererStore): Promise<void> {
  bindStarterReclaim(store);
  await seedStarterWorkspace(store, async () => (await currentSessionToken()) !== undefined).catch(
    (error) => {
      console.error("starter workspace seeding failed", error);
    },
  );
  await seedRelationshipFixture(store).catch((error) => {
    console.error("relationship fixture seeding failed", error);
  });
}

function captureLaunchShare(store: RendererStore): void {
  const launchCapture = parseLaunchCapture(window.location.search);
  if (!launchCapture) {
    return;
  }
  window.history.replaceState(null, "", stripLaunchCapture(window.location.href));
  applyLaunchCapture(store, launchCapture).catch((error) => {
    console.error("launch capture failed", error);
    showToast({
      message: t("shell.captureFailed"),
      durationMs: 8_000,
    });
  });
}

function firstRenderShowsRawEditor(state: RendererState): boolean {
  return (
    projectSettings(state.settings).editorDefaultRawMode ||
    state.panes.some(
      (pane) => pane.activeNoteId !== null && rendersRawEditor(state, pane.activeNoteId),
    )
  );
}

type LiveListeners = {
  sync: Awaited<ReturnType<typeof listenForSyncChanges>>;
  unlistenSessionExpiry: UnlistenFn;
  history: Awaited<ReturnType<typeof listenForHistory>>;
};

async function listenBeforeBootstrap(): Promise<LiveListeners> {
  const [sync, sessionExpiry, history] = await Promise.allSettled([
    listenForSyncChanges(),
    listenForExpiredSession(),
    listenForHistory(),
  ]);
  if (
    sync.status === "fulfilled" &&
    sessionExpiry.status === "fulfilled" &&
    history.status === "fulfilled"
  ) {
    return { sync: sync.value, unlistenSessionExpiry: sessionExpiry.value, history: history.value };
  }
  if (sync.status === "fulfilled") sync.value.stopListening();
  if (sessionExpiry.status === "fulfilled") sessionExpiry.value();
  if (history.status === "fulfilled") history.value.dispose();
  const failure = [sync, sessionExpiry, history].find((result) => result.status === "rejected");
  throw failure?.reason;
}

/**
 * Opens the workspace and mounts the application. Live event listeners are
 * subscribed before bootstrap so nothing published during it is lost. Resolves
 * with a `detach` that flushes and unbinds everything the session registered,
 * so the tab can give the durable database up without losing accepted writes.
 */
export async function openWorkspace(root: Root): Promise<() => Promise<void>> {
  let history: Awaited<ReturnType<typeof listenForHistory>> | null = null;
  let sync: Awaited<ReturnType<typeof listenForSyncChanges>> | null = null;
  let unlistenSessionExpiry: UnlistenFn | null = null;
  let unlistenOpenedFiles: UnlistenFn | null = null;
  let unbindAgentBridge: (() => void) | null = null;
  let unlistenQuickAdd: UnlistenFn | null = null;
  let unbindLanguage: (() => void) | null = null;
  try {
    ({ sync, unlistenSessionExpiry, history } = await listenBeforeBootstrap());
    const store = await loadWorkspaceStore();
    const unbindWindowClosePersistence = await bindDesktopWindowClose(store);
    const disposeUiPersistence = bindUiPersistence(store);
    history.attach(store);
    sync.attach(store);
    const liveSync = sync;
    const liveHistory = history;
    function teardownSession(): void {
      liveSync.dispose();
      liveHistory.dispose();
      unlistenSessionExpiry?.();
      unlistenOpenedFiles?.();
      unlistenQuickAdd?.();
      unbindAgentBridge?.();
      unbindLanguage?.();
      unbindWindowClosePersistence();
      unbindLockSession();
      unbindThemeColor();
      disposeUiPersistence();
    }
    window.addEventListener("pagehide", teardownSession, { once: true });
    await seedWorkspace(store);
    bindSettingsToRoot(store, document.documentElement);
    const unbindLockSession = bindLockSession(store);
    const unbindThemeColor = bindThemeColor(store, document.documentElement);
    unbindLanguage = await bindLanguage(store);
    void announcePersistenceRisk();
    captureLaunchShare(store);
    const openedFiles = isBrowserRuntime() ? null : bindOpenedFiles(store);
    installEditorExtensions(store);
    if (firstRenderShowsRawEditor(store.getState())) {
      await preloadRawMarkdownEditor();
    }
    await preloadRouteSurfaces(resolveAppRoute(window.location.hash));
    root.render(
      <StrictMode>
        <App store={store} />
      </StrictMode>,
    );
    if (openedFiles) {
      unlistenOpenedFiles = await openedFiles;
    }
    if (!isBrowserRuntime()) {
      bindQuickAddTasks(store)
        .then((unlisten) => {
          unlistenQuickAdd = unlisten;
        })
        .catch((error) => console.error("quick add could not attach", error));
      import("@/features/agents/bridge")
        .then((module) => module.bindAgentBridge(store))
        .then((unbind) => {
          unbindAgentBridge = unbind;
        })
        .catch((error: unknown) => console.error("agent access could not attach", error));
    }
    return async () => {
      window.removeEventListener("pagehide", teardownSession);
      await flushPendingWork();
      teardownSession();
    };
  } catch (error) {
    history?.dispose();
    sync?.stopListening();
    unlistenSessionExpiry?.();
    unlistenOpenedFiles?.();
    throw error;
  }
}
