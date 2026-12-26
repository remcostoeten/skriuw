import { useT } from "@/shared/i18n/use-t";
import type { KeyboardEvent, RefObject } from "react";
import { useShortcutHints } from "@/commands/hints";
import { FolderPlusIcon, NewNoteIcon } from "@/shared/icons/static";
import { KeyCaps } from "@/shared/ui/key-caps";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { createFolderInSpace, createNoteInSpace } from "./operations";

type Props = {
  store: RendererStore;
  treeRef: RefObject<HTMLDivElement | null>;
  title: string;
};

const EMPTY_SHORTCUT_IDS = ["createNote", "createFolder"] as const;

const actionClass =
  "flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12.5px] font-medium text-foreground/70 outline-none hover:bg-muted hover:text-foreground/88 focus-visible:bg-foreground/[0.16] focus-visible:text-foreground pointer-coarse:h-11";

function onActionKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  event.preventDefault();
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const index = buttons.findIndex((button) => button === document.activeElement);
  const step = event.key === "ArrowDown" ? 1 : -1;
  buttons[(index + step + buttons.length) % buttons.length]?.focus();
}

export function EmptySpace({ store, treeRef, title }: Props) {
  const t = useT();
  const hints = useShortcutHints(store, EMPTY_SHORTCUT_IDS);
  return (
    <div
      ref={treeRef}
      className="min-h-0 flex-1 overflow-y-auto px-1.5"
      role="group"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={onActionKeyDown}
    >
      <p className="m-0 px-2 pt-2.5 pb-2 text-[12.5px] leading-normal wrap-anywhere text-muted-foreground">
        {t("sidebar.noNotesIn", { title })}
      </p>
      <button type="button" className={actionClass} onClick={() => createNoteInSpace(store)}>
        <NewNoteIcon size={14} className="shrink-0 text-muted-foreground/70" />
        {t("sidebar.newNote")}
        {hints.createNote && (
          <KeyCaps keys={hints.createNote.split(/\s+/)} className="ml-auto pointer-coarse:hidden" />
        )}
      </button>
      <button type="button" className={actionClass} onClick={() => createFolderInSpace(store)}>
        <FolderPlusIcon size={14} className="shrink-0 text-muted-foreground/70" />
        {t("sidebar.newFolder")}
        {hints.createFolder && (
          <KeyCaps
            keys={hints.createFolder.split(/\s+/)}
            className="ml-auto pointer-coarse:hidden"
          />
        )}
      </button>
    </div>
  );
}
