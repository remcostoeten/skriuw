import { useMemo, useState, type DragEvent } from "react";
import { MEDIA_DRAG_TYPE, type FolderScope } from "@/features/media/media-folder-bar";
import { listMediaFolders, type MediaLibraryEntry } from "@/features/media/media-library-model";
import type { MediaLibrary } from "@/features/media/use-media-library";
import { isDeletableMedia } from "@/features/media/views/model";

export type FolderOption = { name: string; count: number };

export type FolderedMediaLibrary = MediaLibrary & {
  folders: readonly FolderOption[];
  moveToNew: (contentHashes: readonly string[]) => void;
  startDrag: (contentHashes: readonly string[], event: DragEvent<HTMLElement>) => void;
  endDrag: () => void;
};

function inScope(entry: MediaLibraryEntry, scope: FolderScope): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "unfiled") return entry.folder === "";
  return entry.folder === scope.name;
}

/**
 * @name useMediaFolders
 * @description Narrows a media library to one folder and adds the folder
 * actions. A folder exists while a file is in it, or while it is being viewed.
 *
 * @example
 * const { library, bar } = useMediaFolders(useMediaLibrary(store));
 */
export function useMediaFolders(source: MediaLibrary) {
  const [scope, setScope] = useState<FolderScope>({ kind: "all" });
  const [creating, setCreating] = useState(false);
  const [pendingMove, setPendingMove] = useState<readonly string[]>([]);
  const [dragging, setDragging] = useState<readonly string[] | null>(null);
  const scopedName = scope.kind === "folder" ? scope.name : null;

  const folders = useMemo(() => {
    const listed = listMediaFolders(source.entries);
    if (scopedName === null || listed.some((folder) => folder.name === scopedName)) return listed;
    return [...listed, { name: scopedName, count: 0 }].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }, [scopedName, source.entries]);
  const entries = useMemo(
    () =>
      scope.kind === "all"
        ? source.entries
        : source.entries.filter((entry) => inScope(entry, scope)),
    [scope, source.entries],
  );

  function moveToNew(contentHashes: readonly string[]): void {
    setPendingMove(contentHashes);
    setCreating(true);
  }

  function changeCreating(next: boolean): void {
    setCreating(next);
    setPendingMove([]);
  }

  function create(name: string): void {
    changeCreating(false);
    if (pendingMove.length > 0) source.move(pendingMove, name);
    else setScope({ kind: "folder", name });
  }

  function startDrag(contentHashes: readonly string[], event: DragEvent<HTMLElement>): void {
    setDragging(contentHashes);
    event.dataTransfer.setData(MEDIA_DRAG_TYPE, contentHashes.join("\n"));
    event.dataTransfer.effectAllowed = "move";
  }

  function endDrag(): void {
    setDragging(null);
  }

  function drop(folder: string, event: DragEvent<HTMLElement>): void {
    const carried = event.dataTransfer.getData(MEDIA_DRAG_TYPE);
    const hashes = dragging ?? (carried === "" ? [] : carried.split("\n"));
    endDrag();
    source.move(hashes, folder);
  }

  const library: FolderedMediaLibrary = {
    ...source,
    entries,
    folders,
    sweep:
      scope.kind === "all" ? source.sweep : () => source.remove(entries.filter(isDeletableMedia)),
    moveToNew,
    startDrag,
    endDrag,
  };

  return {
    library,
    scope,
    key: scope.kind === "folder" ? `folder:${scope.name}` : scope.kind,
    bar: {
      scope,
      folders,
      totalCount: source.entries.length,
      unfiledCount: source.entries.filter((entry) => entry.folder === "").length,
      dragging: dragging !== null,
      creating,
      onScopeChange: setScope,
      onDropOn: drop,
      onCreatingChange: changeCreating,
      onCreate: create,
    },
  };
}
