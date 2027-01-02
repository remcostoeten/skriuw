import { useT } from "@/shared/i18n/use-t";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { FolderIcon, FolderPlusIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { settingsSegmentGroup, settingsTransition } from "@/shared/ui/settings-controls";
import { clampMediaText, MEDIA_FOLDER_MAX_BYTES } from "@/features/media/media-library-model";

export type FolderScope = { kind: "all" } | { kind: "unfiled" } | { kind: "folder"; name: string };

export const MEDIA_DRAG_TYPE = "application/x-skriuw-media";

type Props = {
  scope: FolderScope;
  folders: readonly { name: string; count: number }[];
  totalCount: number;
  unfiledCount: number;
  dragging: boolean;
  creating: boolean;
  onScopeChange: (scope: FolderScope) => void;
  onDropOn: (folder: string, event: DragEvent<HTMLElement>) => void;
  onCreatingChange: (creating: boolean) => void;
  onCreate: (name: string) => void;
};

const chipClass = cn(
  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent bg-transparent px-2.5 py-1 text-[11.5px] text-theme-secondary hover:text-foreground aria-pressed:bg-theme-active aria-pressed:text-foreground data-[drop=true]:border-foreground/50 data-[drop=true]:bg-theme-hover data-[drop=true]:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-[13px]",
  settingsTransition,
);

export function MediaFolderBar({
  scope,
  folders,
  totalCount,
  unfiledCount,
  dragging,
  creating,
  onScopeChange,
  onDropOn,
  onCreatingChange,
  onCreate,
}: Props) {
  const t = useT();
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  function dropProps(folder: string) {
    return {
      "data-drop": dragging && dropTarget === folder,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!dragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(folder);
      },
      onDragLeave: () => setDropTarget((current) => (current === folder ? null : current)),
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setDropTarget(null);
        onDropOn(folder, event);
      },
    };
  }

  return (
    <div
      role="group"
      aria-label={t("settingsMedia.folders")}
      className="flex shrink-0 items-center gap-2 px-4 py-2 max-[899px]:px-3"
    >
      <span className={cn(settingsSegmentGroup, "min-w-0 overflow-x-auto")}>
        <button
          type="button"
          aria-pressed={scope.kind === "all"}
          className={chipClass}
          onClick={() => onScopeChange({ kind: "all" })}
        >
          {t("settingsMedia.allFiles")}
          <span className="tabular-nums text-theme-dim">{totalCount}</span>
        </button>
        <button
          type="button"
          aria-pressed={scope.kind === "unfiled"}
          className={chipClass}
          onClick={() => onScopeChange({ kind: "unfiled" })}
          {...dropProps("")}
        >
          {t("settingsMedia.unfiled")}
          <span className="tabular-nums text-theme-dim">{unfiledCount}</span>
        </button>
        {folders.map((folder) => (
          <button
            key={folder.name}
            type="button"
            aria-pressed={scope.kind === "folder" && scope.name === folder.name}
            className={chipClass}
            onClick={() => onScopeChange({ kind: "folder", name: folder.name })}
            {...dropProps(folder.name)}
          >
            <FolderIcon size={13} />
            <span className="max-w-40 truncate">{folder.name}</span>
            <span className="tabular-nums text-theme-dim">{folder.count}</span>
          </button>
        ))}
      </span>
      {creating ? (
        <NewFolderInput onCancel={() => onCreatingChange(false)} onSubmit={onCreate} />
      ) : (
        <button
          type="button"
          className={cn(chipClass, "border-border")}
          onClick={() => onCreatingChange(true)}
        >
          <FolderPlusIcon size={13} />
          {t("settingsMedia.folderNew")}
        </button>
      )}
    </div>
  );
}

function NewFolderInput({
  onCancel,
  onSubmit,
}: {
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // A menu that opened this input traps focus until its own effects clean up.
  useEffect(() => inputRef.current?.focus(), []);
  return (
    <form
      className="flex shrink-0 items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const folder = clampMediaText(name, MEDIA_FOLDER_MAX_BYTES);
        if (folder === "") {
          onCancel();
          return;
        }
        onSubmit(folder);
      }}
    >
      <input
        ref={inputRef}
        type="text"
        value={name}
        aria-label={t("settingsMedia.folderName")}
        placeholder={t("settingsMedia.folderName")}
        className="h-7 w-36 rounded-md border border-border bg-background px-2 text-[12px] outline-none placeholder:text-muted-foreground hover:border-foreground/20 focus-visible:border-foreground/40 pointer-coarse:h-11 pointer-coarse:text-[14px]"
        onChange={(event) => setName(event.currentTarget.value)}
        onBlur={() => {
          if (name.trim() === "") onCancel();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          }
        }}
      />
    </form>
  );
}
