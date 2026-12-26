import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { EditorRuntime } from "../session/runtime";
import { isVimVisual } from "../vim/plugin";
import { closedBubbleMenu, computeBubbleMenu } from "./bubble";
import type { EditorMenuStore } from "./menu-store";

export type BubbleController = ReturnType<typeof createBubbleController>;

export function createBubbleController(runtime: EditorRuntime, menus: EditorMenuStore) {
  const { session, vimHost } = runtime;
  let frame: number | null = null;
  let dismissed: { from: number; to: number } | null = null;

  function cancelMeasure(): void {
    if (frame === null) return;
    window.cancelAnimationFrame(frame);
    frame = null;
  }

  function close(): void {
    cancelMeasure();
    menus.set("bubble", closedBubbleMenu);
  }

  function suppressed(state: EditorState): boolean {
    return (
      state.selection.empty ||
      menus.get("link").editing ||
      dismissed !== null ||
      isVimVisual(state, vimHost.enabled())
    );
  }

  function scheduleMeasure(): void {
    if (frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      const view = session.view;
      if (!view) return;
      menus.set("bubble", suppressed(view.state) ? closedBubbleMenu : computeBubbleMenu(view));
    });
  }

  function follow(state: EditorState): void {
    if (
      dismissed &&
      (dismissed.from !== state.selection.from || dismissed.to !== state.selection.to)
    ) {
      dismissed = null;
    }
    if (suppressed(state)) close();
    else scheduleMeasure();
  }

  /**
   * Escape closes the bubble menu and keeps it closed for the selection it was
   * opened on, so the menu does not pop straight back in on the next
   * transaction the way a plain close would.
   */
  function cancel(view: EditorView): void {
    const { from, to } = view.state.selection;
    dismissed = { from, to };
    close();
    view.focus();
  }

  return { close, cancelMeasure, follow, cancel };
}
