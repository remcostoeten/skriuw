import { lazy } from "react";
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
