import { t } from "@/shared/i18n/translate";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { shortcutDefinition } from "@/commands/bindings";
import { SPACE_INDEX_ACTION_IDS } from "@/commands/definitions";
import { onRoute, type AppCommand } from "@/commands/registry";
import { targetNoteId } from "@/features/notes/target-note";
import { setNodePinned } from "@/features/notes/operations";
import {
  duplicateCurrentNote,
  restoreTrashedNote,
  trashCurrentNote,
} from "@/features/notes/current-note";
import {
  describeEmptyNoteCount,
  restoreEmptyNotes,
  trashEmptyNotes,
} from "@/features/notes/empty-notes";
import { focusedPaneNoteId } from "@/features/notes/navigation";
import { renameCurrentNote } from "@/features/sidebar/tree-state";
import {
  CopyIcon,
  EraserIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  NewNoteIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from "@/shared/icons/static";
import { showToast } from "@/shared/ui/toast";
import { captureRenameReturnFocus } from "./rename-focus";
import { requestSidebarSearch } from "./search/request";
import { createFolderInSpace, createNoteInSpace, openSpaceAt } from "./spaces/operations";
import { requestSpacePanel } from "./spaces/request";

const onNotesRoute = onRoute("notes");

/** One hidden command per digit key; the cheat sheet lists the bindings instead. */
function spaceIndexCommands(store: RendererStore): AppCommand[] {
  return SPACE_INDEX_ACTION_IDS.map((shortcut, position) => ({
    id: `open-space-${position}`,
    label: shortcutDefinition(shortcut).label,
    group: "Navigation",
    keywords: ["space"],
    shortcut,
    visible: () => false,
    enabled: onNotesRoute,
    run: () => {
      openSpaceAt(store, position);
    },
  }));
}

export function sidebarCommands(store: RendererStore, openSidebar: () => void): AppCommand[] {
  return [
    ...spaceIndexCommands(store),
    {
      id: "switch-space",
      label: t("sidebar.switchSpace"),
      group: "Navigation",
      keywords: ["space", "area", "workspace", "switch"],
      icon: <FolderOpenIcon size={15} />,
      shortcut: "openSpaceSwitcher",
      hint: shortcutDefinition("openSpaceSwitcher").description,
      enabled: onNotesRoute,
      run: () => {
        openSidebar();
        requestSpacePanel("switch");
      },
    },
    {
      id: "new-space",
      label: t("sidebar.newSpace"),
      group: "Actions",
      keywords: ["create", "space", "area", "folder"],
      icon: <PlusIcon size={15} />,
      shortcut: "createSpace",
      hint: shortcutDefinition("createSpace").description,
      enabled: onNotesRoute,
      run: () => {
        openSidebar();
        requestSpacePanel("create");
      },
    },
    {
      id: "new-note",
      label: t("sidebar.newNote"),
      group: "Actions",
      keywords: ["create"],
      icon: <NewNoteIcon size={15} />,
      shortcut: "createNote",
      enabled: onNotesRoute,
      run: () => createNoteInSpace(store),
    },
    {
      id: "new-folder",
      label: t("sidebar.newFolder"),
      group: "Actions",
      keywords: ["create"],
      icon: <FolderPlusIcon size={15} />,
      shortcut: "createFolder",
      enabled: onNotesRoute,
      run: () => createFolderInSpace(store),
    },
    {
      id: "search-notes",
      label: t("sidebar.searchNotes"),
      group: "Navigation",
      keywords: ["search", "find", "notes", "sidebar", "filter"],
      icon: <SearchIcon size={15} />,
      shortcut: "searchNotes",
      hint: shortcutDefinition("searchNotes").description,
      enabled: onNotesRoute,
      run: () => {
        openSidebar();
        requestSidebarSearch();
      },
    },
    {
      id: "toggle-pin-note",
      label: t("sidebar.pinCurrentNote"),
      group: "Actions",
      keywords: ["pin", "unpin", "favorite", "shelf"],
      icon: <PinIcon size={15} />,
      shortcut: "togglePinNote",
      enabled: (state) => targetNoteId(state) !== null,
      run: () => {
        const state = store.getState();
        const noteId = targetNoteId(state);
        if (!noteId) {
          return;
        }
        const pinned = (state.sourceNodes.get(noteId)?.pinnedAt ?? null) !== null;
        setNodePinned(store, noteId, !pinned);
      },
    },
    {
      id: "rename-current-note",
      label: t("sidebar.renameCurrentNote"),
      group: "Actions",
      keywords: ["rename", "title", "name"],
      icon: <PencilIcon size={15} />,
      shortcut: "renameCurrentNote",
      enabled: (state, ui) => onNotesRoute(state, ui) && focusedPaneNoteId(state) !== null,
      run: () => {
        openSidebar();
        captureRenameReturnFocus();
        renameCurrentNote(store);
      },
    },
    {
      id: "duplicate-current-note",
      label: t("sidebar.duplicateCurrentNote"),
      group: "Actions",
      keywords: ["duplicate", "copy", "clone"],
      icon: <CopyIcon size={15} />,
      shortcut: "duplicateCurrentNote",
      hint: shortcutDefinition("duplicateCurrentNote").description,
      enabled: (state, ui) => onNotesRoute(state, ui) && targetNoteId(state) !== null,
      run: () => {
        captureRenameReturnFocus();
        void duplicateCurrentNote(store, targetNoteId(store.getState())).then((duplicated) => {
          if (duplicated === null) {
            return;
          }
          openSidebar();
          renameCurrentNote(store);
        });
      },
    },
    {
      id: "trash-current-note",
      label: t("sidebar.trashCurrentNote"),
      group: "Actions",
      keywords: ["trash", "delete", "remove"],
      icon: <Trash2Icon size={15} />,
      shortcut: "trashCurrentNote",
      hint: shortcutDefinition("trashCurrentNote").description,
      enabled: (state, ui) => onNotesRoute(state, ui) && focusedPaneNoteId(state) !== null,
      run: () => {
        void trashCurrentNote(store).then((trashed) => {
          if (trashed === null) {
            return;
          }
          showToast({
            message: t("sidebar.movedToTrash", { title: trashed.title }),
            action: {
              label: t("sidebar.undo"),
              run: () => restoreTrashedNote(store, trashed.noteId),
            },
          });
        });
      },
    },
    {
      id: "trash-empty-notes",
      label: t("sidebar.cleanUpEmptyNotes"),
      group: "Actions",
      keywords: ["empty", "blank", "untitled", "cleanup", "trash", "delete", "remove", "bulk"],
      icon: <EraserIcon size={15} />,
      hint: t("sidebar.cleanUpEmptyHint"),
      run: () => {
        void trashEmptyNotes(store).then((cleanup) => {
          if (cleanup.noteIds.length === 0) {
            showToast({ message: t("sidebar.noEmptyNotes") });
            return;
          }
          showToast({
            message: t("sidebar.movedDescribedToTrash", {
              description: describeEmptyNoteCount(cleanup.noteIds.length),
            }),
            action: { label: t("sidebar.undo"), run: () => restoreEmptyNotes(store, cleanup) },
          });
        });
      },
    },
  ];
}
