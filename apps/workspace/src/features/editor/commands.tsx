import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { onRoute, type AppCommand } from "@/commands/registry";
import { toggleAnnotateMode } from "@/features/editor/annotate-mode";
import { toggleEditorMode } from "@/features/editor/editor-mode";
import { flushPendingWork } from "@/store/pending-work";
import { updateSetting } from "@/features/settings/update-settings";
import { hasCoarsePointer } from "@/shared/viewport/queries";
import {
  dimsFocusParagraphs,
  showsEditorLineNumbers,
  usesTypewriterScrolling,
  usesVimMode,
} from "@/features/settings/settings-model";
import {
  AlignCenterIcon,
  FileTextIcon,
  KeyboardIcon,
  ListOrderedIcon,
  PencilIcon,
  PilcrowIcon,
  ReplaceIcon,
  SearchIcon,
} from "@/shared/icons/static";
import { openEditorSearch, openEditorSearchAndReplace } from "./search-controller";
import { t } from "@/shared/i18n/translate";

const onNotesRoute = onRoute("notes");

export function editorCommands(store: RendererStore): AppCommand[] {
  return [
    {
      id: "toggle-editor-mode",
      get label() {
        return t("editor.toggleRawCommand");
      },
      group: "Actions",
      keywords: ["raw", "markdown", "source", "editor"],
      icon: <FileTextIcon size={15} />,
      shortcut: "toggleEditorMode",
      enabled: (state) => state.activeNoteId !== null,
      run: () => {
        const noteId = store.getState().activeNoteId;
        if (!noteId) {
          return;
        }
        void flushPendingWork().finally(() => {
          toggleEditorMode(store, noteId);
        });
      },
    },
    {
      id: "toggle-vim-mode",
      get label() {
        return t("editor.toggleVimCommand");
      },
      group: "Actions",
      keywords: ["vim", "modal", "keybindings", "normal", "insert", "motions"],
      icon: <KeyboardIcon size={15} />,
      shortcut: "toggleVimMode",
      visible: () => !hasCoarsePointer(),
      run: () => {
        updateSetting(store, "vimMode", !usesVimMode(store.getState().settings));
      },
    },
    {
      id: "toggle-line-numbers",
      get label() {
        return t("editor.toggleLineNumbersCommand");
      },
      group: "Actions",
      keywords: ["line", "numbers", "gutter", "rows", "editor"],
      icon: <ListOrderedIcon size={15} />,
      run: () => {
        updateSetting(
          store,
          "editorLineNumbers",
          !showsEditorLineNumbers(store.getState().settings),
        );
      },
    },
    {
      id: "toggle-typewriter-scrolling",
      get label() {
        return t("editor.toggleTypewriterCommand");
      },
      group: "Actions",
      keywords: ["typewriter", "centre", "center", "caret", "scroll", "writing"],
      icon: <AlignCenterIcon size={15} />,
      shortcut: "toggleTypewriterScrolling",
      run: () => {
        updateSetting(
          store,
          "typewriterScrolling",
          !usesTypewriterScrolling(store.getState().settings),
        );
      },
    },
    {
      id: "toggle-focus-dim",
      get label() {
        return t("editor.toggleFocusDimCommand");
      },
      group: "Actions",
      keywords: ["focus", "dim", "fade", "paragraph", "sentence", "writing"],
      icon: <PilcrowIcon size={15} />,
      run: () => {
        updateSetting(store, "focusDimParagraphs", !dimsFocusParagraphs(store.getState().settings));
      },
    },
    {
      id: "annotate-note",
      get label() {
        return t("editor.annotateNoteCommand");
      },
      group: "Actions",
      keywords: ["draw", "annotate", "ink", "pen", "highlight", "sketch"],
      icon: <PencilIcon size={15} />,
      shortcut: "toggleAnnotateMode",
      enabled: (state) => state.activeNoteId !== null,
      run: () => toggleAnnotateMode(store),
    },
    {
      id: "find-in-note",
      get label() {
        return t("editor.findInNoteCommand");
      },
      group: "Editor",
      keywords: ["search", "replace", "find"],
      icon: <SearchIcon size={15} />,
      shortcut: "findInNote",
      enabled: (state, ui) => onNotesRoute(state, ui) && state.activeNoteId !== null,
      run: openEditorSearch,
    },
    {
      id: "find-and-replace-in-note",
      get label() {
        return t("editor.findReplaceCommand");
      },
      group: "Editor",
      keywords: ["search", "replace", "substitute", "find"],
      icon: <ReplaceIcon size={15} />,
      shortcut: "findAndReplaceInNote",
      enabled: (state, ui) => onNotesRoute(state, ui) && state.activeNoteId !== null,
      run: openEditorSearchAndReplace,
    },
  ];
}
