import { useState, type MouseEvent } from "react";
import type { MediaLibraryEntry } from "@/features/media/media-library-model";
import type { FolderedMediaLibrary } from "@/features/media/use-media-folders";
import { useT } from "@/shared/i18n/use-t";
import { CheckIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { MoveMenu } from "./folders";
import { hashRange, isDeletableMedia } from "./model";
import { DeleteButton } from "./parts";
import { quietButton } from "./styles";

export type MediaSelection = ReturnType<typeof useMediaSelection>;

/**
 * @name useMediaSelection
 * @description Multi-select over the listed files: a select mode, Ctrl or Cmd
 * click to toggle and Shift click to select a range.
 *
 * @example
 * const selection = useMediaSelection(entries);
 * if (!selection.pick(event, entries, hash)) open(hash);
 */
export function useMediaSelection(entries: readonly MediaLibraryEntry[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const chosen = entries.filter((entry) => selected.has(entry.contentHash));

  function toggle(hash: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(hash)) next.add(hash);
      return next;
    });
    setAnchor(hash);
  }

  function pick(event: MouseEvent, ordered: readonly MediaLibraryEntry[], hash: string): boolean {
    if (event.shiftKey) {
      const range = hashRange(ordered, anchor, hash);
      setSelected((current) => new Set([...current, ...range]));
      if (anchor === null) setAnchor(hash);
      return true;
    }
    if (picking || chosen.length > 0 || event.ctrlKey || event.metaKey) {
      toggle(hash);
      return true;
    }
    return false;
  }

  return {
    selected,
    chosen,
    selecting: picking || chosen.length > 0,
    total: entries.length,
    toggle,
    pick,
    start: () => setPicking(true),
    selectAll: () => setSelected(new Set(entries.map((entry) => entry.contentHash))),
    clear: () => {
      setPicking(false);
      setSelected(new Set());
      setAnchor(null);
    },
  };
}

type Props = {
  library: FolderedMediaLibrary;
  selection: MediaSelection;
};

export function SelectionControls({ library, selection }: Props) {
  const t = useT();
  const { chosen } = selection;
  const deletable = chosen.filter(isDeletableMedia);

  return (
    <>
      <span className="shrink-0 text-[13px] tabular-nums text-foreground" role="status">
        {t("media.filesSelected", { count: chosen.length })}
      </span>
      <button type="button" className={quietButton} onClick={selection.selectAll}>
        {t("media.selectAllCount", { count: selection.total })}
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <MoveMenu
          library={library}
          contentHashes={chosen.map((entry) => entry.contentHash)}
          onMoved={selection.clear}
        />
        <DeleteButton
          count={deletable.length}
          label={
            deletable.length === chosen.length
              ? t("settingsMedia.delete")
              : t("settingsMedia.deleteUnused", { count: deletable.length })
          }
          onConfirm={() => {
            library.remove(deletable);
            selection.clear();
          }}
        />
        <button type="button" className={quietButton} onClick={selection.clear}>
          {t("settingsMedia.done")}
        </button>
      </span>
    </>
  );
}

export function SelectionMark({ chosen }: { chosen: boolean }) {
  return (
    <span
      className={cn(
        "grid size-[18px] place-items-center rounded-full border-[1.5px] border-white",
        chosen ? "bg-white text-black" : "bg-black/35 text-transparent",
      )}
    >
      <CheckIcon size={12} />
    </span>
  );
}
