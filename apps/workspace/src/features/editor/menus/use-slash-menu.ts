import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { copyBlockReference } from "../embeds/copy";
import { pickExcalidrawFile } from "../excalidraw/files";
import { insertExcalidrawScene } from "../excalidraw/insert";
import type { EditorAssistant } from "../extensions";
import type { LibraryMediaKind } from "../media/library-picker";
import { slashMenuState } from "../schema";
import type { EditorRuntime } from "../session/runtime";
import {
  type SlashAction,
  type SlashCommand,
  applySlashCommand,
  filterSlashItems,
} from "./slash-commands";
import {
  SLASH_MENU_MAX_HEIGHT,
  SLASH_MENU_WIDTH,
  type SlashMenu,
  closedSlashMenu,
  slashMenuEqual,
} from "./slash-state";

export type SlashMenuController = {
  isOpen: () => boolean;
  /** Follows the editor state after a transaction. */
  follow: (view: EditorView, state: EditorState) => void;
  handleKeyDown: (view: EditorView, event: KeyboardEvent) => boolean;
  run: (view: EditorView | null, command: SlashCommand) => void;
  hover: (index: number) => void;
  close: () => void;
};

type ControllerOptions = {
  runtime: EditorRuntime;
  assistant: EditorAssistant | null;
  menuRef: RefObject<SlashMenu>;
  setMenu: (next: SlashMenu | ((previous: SlashMenu) => SlashMenu)) => void;
  pickMedia: (kind: LibraryMediaKind) => void;
};

function createSlashMenuController({
  runtime,
  assistant,
  menuRef,
  setMenu,
  pickMedia,
}: ControllerOptions): SlashMenuController {
  let dismissed = false;

  function runAction(view: EditorView, action: SlashAction | null): void {
    if (action === "pick-image") {
      pickMedia("image");
      return;
    }
    if (action === "pick-video") {
      pickMedia("video");
      return;
    }
    if (action === "open-emoji") {
      view.dispatch(view.state.tr.insertText(":"));
      view.focus();
      return;
    }
    if (action === "record-audio") {
      assistant?.recordAudio?.();
      return;
    }
    if (action === "dictate") {
      assistant?.dictate?.();
      return;
    }
    if (action === "copy-block-reference") {
      const { store, activeNoteId } = runtime.session;
      if (activeNoteId !== null) copyBlockReference(store, view, activeNoteId, null);
      view.focus();
      return;
    }
    if (action === "import-excalidraw") {
      pickExcalidrawFile()
        .then((scene) => {
          if (scene === null || runtime.session.view !== view) return;
          insertExcalidrawScene(view, scene, null);
          view.focus();
        })
        .catch((error: unknown) => console.error("excalidraw import failed", error));
    }
  }

  /**
   * The emoji command re-opens the menu under its own trigger, so closing on the
   * way out would immediately hide the picker it just asked for.
   */
  function run(view: EditorView | null, command: SlashCommand): void {
    if (!view) {
      setMenu(closedSlashMenu);
      return;
    }
    const action = applySlashCommand(view, command, menuRef.current.trigger);
    runAction(view, action);
    if (action !== "open-emoji") setMenu(closedSlashMenu);
  }

  function follow(view: EditorView, state: EditorState): void {
    const menu = slashMenuState(state);
    if (!menu.open) {
      dismissed = false;
      if (menuRef.current.open) setMenu(closedSlashMenu);
      return;
    }
    if (dismissed) return;
    const coords = view.coordsAtPos(state.selection.from);
    const openUp = coords.bottom + 4 + SLASH_MENU_MAX_HEIGHT > window.innerHeight;
    setMenu((previous) => {
      const next: SlashMenu = {
        open: true,
        trigger: menu.trigger,
        query: menu.query,
        index:
          previous.query === menu.query && previous.trigger === menu.trigger ? previous.index : 0,
        x: Math.max(12, Math.min(coords.left, window.innerWidth - SLASH_MENU_WIDTH - 12)),
        y: openUp ? coords.top - 4 : coords.bottom + 4,
        openUp,
      };
      return slashMenuEqual(previous, next) ? previous : next;
    });
  }

  function handleKeyDown(view: EditorView, event: KeyboardEvent): boolean {
    const menu = menuRef.current;
    if (!menu.open) return false;
    if (event.key === "Escape") {
      dismissed = true;
      setMenu(closedSlashMenu);
      return true;
    }
    const commands = filterSlashItems(menu.trigger, menu.query);
    if (commands.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setMenu((previous) => ({
        ...previous,
        index: (previous.index + direction + commands.length) % commands.length,
      }));
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      const command = commands[menu.index % commands.length];
      if (command) run(view, command);
      else setMenu(closedSlashMenu);
      return true;
    }
    return false;
  }

  return {
    isOpen: () => menuRef.current.open,
    follow,
    handleKeyDown,
    run,
    hover: (index) => setMenu((previous) => ({ ...previous, index })),
    close: () => {
      if (menuRef.current !== closedSlashMenu) setMenu(closedSlashMenu);
    },
  };
}

export function useSlashMenu(runtime: EditorRuntime, assistant: EditorAssistant | null) {
  const [menu, setMenu] = useState<SlashMenu>(closedSlashMenu);
  const [mediaKind, setMediaKind] = useState<LibraryMediaKind | null>(null);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const attachSelected = useCallback((node: HTMLButtonElement | null) => {
    selectedRef.current = node;
  }, []);
  useLayoutEffect(() => {
    if (menu.open) selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [menu.open, menu.index, menu.query]);
  const [controller] = useState(() =>
    createSlashMenuController({ runtime, assistant, menuRef, setMenu, pickMedia: setMediaKind }),
  );
  const closeMediaLibrary = useCallback(() => setMediaKind(null), []);
  return { menu, controller, attachSelected, mediaKind, closeMediaLibrary };
}
