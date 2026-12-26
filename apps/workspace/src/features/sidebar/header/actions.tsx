import { useT } from "@/shared/i18n/use-t";
import { motion } from "motion/react";
import type { RefObject } from "react";
import { useShortcutHints } from "@/commands/hints";
import { AppIcon } from "@/shared/icons/app-icon";
import {
  CommandIcon,
  FolderPlusIcon,
  FoldVerticalIcon,
  SearchIcon,
  UnfoldVerticalIcon,
} from "@/shared/icons/static";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { createFolderInSpace, createNoteInSpace } from "../spaces/operations";
import { toggleAllFolders } from "../tree/operations";
import { HEADER_SWAP_TRANSITION } from "./swap";

type Props = {
  store: RendererStore;
  isNarrow: boolean;
  isSearchOpen: boolean;
  searchTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenSearch: () => void;
  onOpenCommandPalette: () => void;
};

const HEADER_SHORTCUT_IDS = [
  "createNote",
  "createFolder",
  "collapseAllFolders",
  "searchNotes",
  "toggleCommandPalette",
] as const;

const headerActionBaseClass =
  "inline-flex items-center justify-center rounded-[7px] text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:bg-sidebar-accent/60 focus-visible:text-foreground focus-visible:shadow-none focus-visible:outline-none";

function selectAnyExpanded(state: RendererState) {
  return state.expandedIds.size > 0;
}

export function HeaderActions({
  store,
  isNarrow,
  isSearchOpen,
  searchTriggerRef,
  onOpenSearch,
  onOpenCommandPalette,
}: Props) {
  const t = useT();
  const shortcutHints = useShortcutHints(store, HEADER_SHORTCUT_IDS);
  const anyExpanded = useRendererSelector(store, selectAnyExpanded);
  const headerActionClass = `${headerActionBaseClass} ${isNarrow ? "h-6 w-6" : "h-7 w-7"} pointer-coarse:h-11 pointer-coarse:w-11`;
  return (
    <motion.div
      animate={isSearchOpen ? { y: -8, opacity: 0, scale: 0.985 } : { y: 0, opacity: 1, scale: 1 }}
      transition={HEADER_SWAP_TRANSITION}
      inert={isSearchOpen}
      aria-hidden={isSearchOpen}
      className={`flex w-full min-w-0 items-center justify-between will-change-transform${isSearchOpen ? " pointer-events-none" : ""}`}
    >
      <Tooltip label={t("sidebar.newNote")} side="bottom" shortcut={shortcutHints.createNote}>
        <button
          type="button"
          className={headerActionClass}
          aria-label={t("sidebar.newNote")}
          onClick={() => createNoteInSpace(store)}
        >
          <AppIcon name="new-note" size={18} />
        </button>
      </Tooltip>
      <Tooltip label={t("sidebar.newFolder")} side="bottom" shortcut={shortcutHints.createFolder}>
        <button
          type="button"
          className={headerActionClass}
          aria-label={t("sidebar.newFolder")}
          onClick={() => createFolderInSpace(store)}
        >
          <FolderPlusIcon size={18} />
        </button>
      </Tooltip>
      <Tooltip
        label={anyExpanded ? t("sidebar.collapseAllFolders") : t("sidebar.expandAllFolders")}
        side="bottom"
        shortcut={anyExpanded ? shortcutHints.collapseAllFolders : undefined}
      >
        <button
          type="button"
          className={headerActionClass}
          aria-label={t("sidebar.toggleAllFolders")}
          onClick={() => toggleAllFolders(store)}
        >
          {anyExpanded ? <FoldVerticalIcon size={16} /> : <UnfoldVerticalIcon size={16} />}
        </button>
      </Tooltip>
      <Tooltip label={t("sidebar.searchNotes")} side="bottom" shortcut={shortcutHints.searchNotes}>
        <button
          ref={searchTriggerRef}
          type="button"
          className={headerActionClass}
          aria-label={t("sidebar.searchNotes")}
          onClick={onOpenSearch}
        >
          <SearchIcon size={16} />
        </button>
      </Tooltip>
      <Tooltip
        label={t("sidebar.commandMenu")}
        side="bottom"
        shortcut={shortcutHints.toggleCommandPalette}
      >
        <button
          type="button"
          className={headerActionClass}
          aria-label={t("sidebar.commandMenu")}
          onClick={onOpenCommandPalette}
        >
          <CommandIcon size={16} />
        </button>
      </Tooltip>
    </motion.div>
  );
}
