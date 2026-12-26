import { registerPendingWork } from "@/store/pending-work";
import { EditorView } from "prosemirror-view";
import { topLevelBlockAt } from "../blocks/commands";
import { createEditorState, emptyDocument } from "../document/cached-note";
import { linkInRange } from "../links/menu";
import { defaultLinkTarget, openLinkAt } from "../links/open";
import type { ImageMenuActions } from "../media/image-context-menu";
import type { EditorMenus } from "../menus/editor-menus";
import type { SlashMenuController } from "../menus/use-slash-menu";
import { reportBackgroundSaveFailure } from "../session/note-saving";
import type { EditorRuntime } from "../session/runtime";
import { withFreshPastedTaskIdentities } from "../tasks/paste";
import { createDispatchTransaction } from "./dispatch-transaction";
import { attachEditorEvents } from "./dom-events";
import { createKeyDownHandler } from "./key-down";
import { createEditorNodeViews } from "./node-views";
import { createPasteDropHandlers } from "./paste-drop";
import { t } from "@/shared/i18n/translate";

const EDITOR_SEMANTICS = {
  role: "textbox",
  "aria-multiline": "true",
  get "aria-label"() {
    return t("editor.noteBody");
  },
};

type Options = {
  host: HTMLElement;
  runtime: EditorRuntime;
  menus: EditorMenus;
  slash: SlashMenuController;
  image: ImageMenuActions;
  openBlockMenu: (position: number, clientX: number, clientY: number) => void;
};

/**
 * Creates the ProseMirror view for one editor and returns its teardown, which
 * flushes the pending save before anything is torn down.
 */
export function mountEditorView({
  host,
  runtime,
  menus,
  slash,
  image,
  openBlockMenu,
}: Options): () => void {
  const { session, boundedWindow, saving, cancelSearchRefresh } = runtime;
  const { store } = session;

  function openTableMenu(
    view: EditorView,
    position: number,
    clientX: number,
    clientY: number,
  ): boolean {
    const block = topLevelBlockAt(view.state.doc, position);
    if (!block || block.node.type.name !== "table") return false;
    openBlockMenu(block.pos, clientX, clientY);
    return true;
  }

  const nodeViews = createEditorNodeViews(session, image);
  const view = new EditorView(host, {
    state: createEditorState(emptyDocument(), session.plugins),
    editable: () => session.activeNoteId !== null,
    attributes: navigator.vendor.startsWith("Apple")
      ? { ...EDITOR_SEMANTICS, "data-native-caret-lingers": "" }
      : EDITOR_SEMANTICS,
    nodeViews: nodeViews.nodeViews,
    dispatchTransaction: createDispatchTransaction(runtime, menus, slash),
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
    ...createPasteDropHandlers(session),
    handleKeyDown: createKeyDownHandler({ runtime, menus, slash, openTableMenu }),
  });
  session.view = view;
  const scrollHost = host.closest<HTMLElement>(".editor-scroll");
  session.scrollHost = scrollHost;
  session.scrollTop = scrollHost?.scrollTop ?? 0;
  const detachEvents = attachEditorEvents({ runtime, menus, view, openTableMenu });
  const unregisterPendingSave = registerPendingWork(() => saving.flushPendingSave());

  return () => {
    // The final save must stay registered until it settles so that a
    // flushPendingWork() issued right after unmount (restore, window close)
    // still waits for it instead of reading a pre-save revision.
    const finalSave = saving.flushPendingSave().catch(reportBackgroundSaveFailure);
    void finalSave.finally(unregisterPendingSave);
    cancelSearchRefresh();
    menus.bubble.cancelMeasure();
    menus.cancelCaretMenus();
    boundedWindow.growth.cancel();
    detachEvents();
    menus.annotation.cancelHoverClose();
    menus.link.cancelHoverClose();
    session.view = null;
    view.destroy();
    nodeViews.destroy();
  };
}
