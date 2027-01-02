import { useRef, useState, type KeyboardEvent, type LiHTMLAttributes } from "react";
import { MEDIA_FOLDER_MAX_BYTES, clampMediaText } from "@/features/media/media-library-model";
import type { FolderedMediaLibrary } from "@/features/media/use-media-folders";
import { useT } from "@/shared/i18n/use-t";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { quietButton } from "./styles";

function useNewFolderChoice() {
  const chosen = useRef(false);
  return {
    choose: () => {
      chosen.current = true;
    },
    keepFocus: (event: Event) => {
      if (chosen.current) event.preventDefault();
      chosen.current = false;
    },
  };
}

type MoveMenuProps = {
  library: FolderedMediaLibrary;
  contentHashes: readonly string[];
  onMoved: () => void;
};

export function MoveMenu({ library, contentHashes, onMoved }: MoveMenuProps) {
  const t = useT();
  const newFolder = useNewFolderChoice();

  function move(folder: string): void {
    library.move(contentHashes, folder);
    onMoved();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={quietButton} disabled={contentHashes.length === 0}>
          {t("settingsMedia.moveTo")}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={newFolder.keepFocus}>
        {library.folders.map((folder) => (
          <DropdownMenuItem key={folder.name} onSelect={() => move(folder.name)}>
            {folder.name}
          </DropdownMenuItem>
        ))}
        {library.folders.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => move("")}>{t("settingsMedia.unfiled")}</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            newFolder.choose();
            library.moveToNew(contentHashes);
            onMoved();
          }}
        >
          {t("settingsMedia.newFolder")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type FolderPickerProps = {
  library: FolderedMediaLibrary;
  contentHashes: readonly string[];
  current?: string;
};

// Inline, because a portalled menu renders underneath the full-screen viewer dialog.
export function FolderPicker({ library, contentHashes, current }: FolderPickerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

  function move(folder: string): void {
    library.move(contentHashes, folder);
    setOpen(false);
    setName("");
  }

  return (
    <div
      data-escape-local={open ? "" : undefined}
      className={cn("flex flex-col items-start", open && "w-full")}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        className={quietButton}
        onClick={() => setOpen(!open)}
      >
        {t("media.moveToFolder")}
      </button>
      {open && (
        <div className="flex w-full flex-col items-start pl-3">
          {library.folders
            .filter((folder) => folder.name !== current)
            .map((folder) => (
              <button
                key={folder.name}
                type="button"
                className={cn(quietButton, "max-w-full")}
                onClick={() => move(folder.name)}
              >
                <span className="truncate">{folder.name}</span>
              </button>
            ))}
          {current !== "" && (
            <button type="button" className={quietButton} onClick={() => move("")}>
              {t("settingsMedia.unfiled")}
            </button>
          )}
          <form
            className="w-full"
            onSubmit={(event) => {
              event.preventDefault();
              const folder = clampMediaText(name, MEDIA_FOLDER_MAX_BYTES);
              if (folder !== "") move(folder);
            }}
          >
            <input
              type="text"
              value={name}
              aria-label={t("settingsMedia.folderNew")}
              placeholder={t("settingsMedia.folderNew")}
              className="h-8 w-full rounded-md border-0 bg-transparent px-2.5 text-[13px] text-foreground outline-none transition-colors duration-150 placeholder:text-muted-foreground hover:bg-theme-hover focus:bg-theme-hover pointer-coarse:h-11"
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </form>
        </div>
      )}
    </div>
  );
}

function openTileMenu(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "." || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new globalThis.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + 24,
      clientY: rect.top + 24,
    }),
  );
}

type MediaTileProps = LiHTMLAttributes<HTMLLIElement> & {
  library: FolderedMediaLibrary;
  contentHash: string;
  selection: ReadonlySet<string>;
  onToggleSelected: () => void;
};

export function MediaTile({
  library,
  contentHash,
  selection,
  onToggleSelected,
  children,
  ...props
}: MediaTileProps) {
  const t = useT();
  const newFolder = useNewFolderChoice();
  const selected = selection.has(contentHash);
  const targets = selected ? [...selection] : [contentHash];

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          {...props}
          draggable
          onDragStart={(event) => library.startDrag(targets, event)}
          onDragEnd={library.endDrag}
          onKeyDown={openTileMenu}
        >
          {children}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={newFolder.keepFocus}>
        <ContextMenuItem onSelect={onToggleSelected}>
          {selected ? t("settingsMedia.deselect") : t("settingsMedia.select")}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            {targets.length > 1
              ? t("settingsMedia.moveFilesTo", { count: targets.length })
              : t("settingsMedia.moveTo")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {library.folders.map((folder) => (
              <ContextMenuItem
                key={folder.name}
                onSelect={() => library.move(targets, folder.name)}
              >
                {folder.name}
              </ContextMenuItem>
            ))}
            {library.folders.length > 0 && <ContextMenuSeparator />}
            <ContextMenuItem onSelect={() => library.move(targets, "")}>
              {t("settingsMedia.unfiled")}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                newFolder.choose();
                library.moveToNew(targets);
              }}
            >
              {t("settingsMedia.newFolder")}
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    </ContextMenu>
  );
}
