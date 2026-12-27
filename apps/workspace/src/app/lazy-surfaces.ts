import { lazy } from "react";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import { deferComponent } from "@/app/deferred-component";
import { preloadMermaidRenderer } from "@/features/editor/diagrams";
import { preloadMathRenderer } from "@/features/editor/math";
import { preloadRawMarkdownEditor } from "@/features/editor/raw-markdown-editor-loader";

export function loadSignInDrawer() {
  return import("@/features/auth/sign-in-drawer");
}

export function loadPromptPlayground() {
  return import("@/features/ai/prompt-playground");
}

export const CloudSignInDrawer = lazy(async () => {
  const module = await loadSignInDrawer();
  return { default: module.CloudSignInDrawer };
});

export const ModelSwitcherHost = lazy(async () => {
  const module = await import("@/features/ai/model-switcher");
  return { default: module.ModelSwitcherHost };
});

export const AiChatHost = lazy(async () => {
  const module = await import("@/features/ai/chat-host");
  return { default: module.AiChatHost };
});

export const RemoteSourceRefresher = lazy(async () => {
  const module = await import("@/features/ai/remote-sources");
  return { default: module.RemoteSourceRefresher };
});

export const JournalAutoTitles = lazy(async () => {
  const module = await import("@/features/journal/auto-title-runner");
  return { default: module.JournalAutoTitles };
});

export const GraphView = lazy(async () => {
  const module = await import("@/features/graph/graph-view");
  return { default: module.GraphView };
});

export const PromptPlaygroundView = lazy(async () => {
  const module = await loadPromptPlayground();
  return { default: module.PromptPlaygroundView };
});

export const CalendarView = deferComponent(async () => {
  const module = await import("@/features/calendar/calendar-view");
  return module.CalendarView;
});

export const CalendarSidebar = deferComponent(async () => {
  const module = await import("@/features/calendar/calendar-sidebar");
  return module.CalendarSidebar;
});

export const HistoryView = deferComponent(async () => {
  const module = await import("@/features/history/history-view");
  return module.HistoryView;
});

export const TasksView = deferComponent(async () => {
  const module = await import("@/features/tasks/tasks-view");
  return module.TasksView;
});

export const DatabaseView = deferComponent(async () => {
  const module = await import("@/features/database/database-view");
  return module.DatabaseView;
});

export const MediaLibraryView = deferComponent(async () => {
  const module = await import("@/features/media/media-library-view");
  return module.MediaLibraryView;
});

export const TrashView = deferComponent(async () => {
  const module = await import("@/features/trash/trash-view");
  return module.TrashView;
});

export const EntityView = deferComponent(async () => {
  const module = await import("@/features/references/entity-view");
  return module.EntityView;
});

export const SettingsDialog = deferComponent(async () => {
  const module = await import("@/features/settings-dialog/settings-dialog");
  return module.SettingsDialog;
});

export const OnScreenKeyboard = deferComponent(async () => {
  const module = await import("@/features/on-screen-keyboard/on-screen-keyboard");
  return module.OnScreenKeyboard;
});

const ROUTE_SURFACES: Partial<Record<AppRoute, readonly { preload(): Promise<void> }[]>> = {
  calendar: [CalendarView, CalendarSidebar],
  history: [HistoryView],
  tasks: [TasksView],
  database: [DatabaseView],
  media: [MediaLibraryView],
  trash: [TrashView],
  tags: [EntityView],
  people: [EntityView],
};

/**
 * @name preloadRouteSurfaces
 * @description Loads the code of the screen a route shows. Startup awaits it
 * before the first render, so a workspace opened on that screen draws it in
 * the first commit.
 *
 * @example
 * await preloadRouteSurfaces(resolveAppRoute(window.location.hash));
 */
export async function preloadRouteSurfaces(route: AppRoute): Promise<void> {
  await Promise.all((ROUTE_SURFACES[route] ?? []).map((surface) => surface.preload()));
}

/**
 * @name warmDeferredSurfaces
 * @description Starts loading every deferred screen and dialog right after the
 * first commit, so navigating to one after startup never waits on a chunk.
 *
 * @example
 * useEffect(() => warmDeferredSurfaces(), []);
 */
export function warmDeferredSurfaces(): void {
  for (const surfaces of Object.values(ROUTE_SURFACES)) {
    for (const surface of surfaces) void surface.preload();
  }
  void SettingsDialog.preload();
  void OnScreenKeyboard.preload();
}

/**
 * @name warmEditorRenderers
 * @description Starts loading the KaTeX, Mermaid and raw Markdown editor
 * chunks right after the first commit, so they finish during startup and
 * opening a note with math, a diagram or raw Markdown never waits on a chunk.
 *
 * @example
 * useEffect(() => warmEditorRenderers(), []);
 */
export function warmEditorRenderers(): void {
  preloadMathRenderer();
  preloadMermaidRenderer();
  void preloadRawMarkdownEditor();
}
