import { useT } from "@/shared/i18n/use-t";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { mediaDisplayName, type MediaLibraryEntry } from "@/features/media/media-library-model";
import { CheckIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { filterMedia, isDeletableMedia, mediaFacts, mediaRatio } from "./model";
import {
  DeleteButton,
  EmptyMedia,
  FileActions,
  MediaFilters,
  NameAndAlt,
  UsageLinks,
  formatDay,
  quietButton,
  usePaged,
  type MediaViewProps,
} from "./parts";
import { Picture } from "./picture";
import { tileNeighbour } from "./tile-focus";
import { Viewer } from "./viewer";

const ROW_HEIGHT = "min(210px, 28vw)";
const measuredRatios = new Map<string, number>();

export function WallView({
  library,
  filter,
  onFilterChange,
  onOpenUsage,
  headerSlot,
}: MediaViewProps) {
  const t = useT();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [openHash, setOpenHash] = useState<string | null>(null);
  const entries = useMemo(() => filterMedia(library.entries, filter), [library.entries, filter]);
  const { shown, more } = usePaged(entries);
  const deletable = entries.filter(isDeletableMedia);
  const chosen = deletable.filter((entry) => selected.has(entry.contentHash));
  const selecting = picking || chosen.length > 0;

  function toggle(hash: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(hash)) next.add(hash);
      return next;
    });
  }

  function clear(): void {
    setPicking(false);
    setSelected(new Set());
  }

  function renderDetails(entry: MediaLibraryEntry) {
    return (
      <div className="flex flex-col gap-6">
        <NameAndAlt entry={entry} library={library} />
        <UsageLinks
          entry={entry}
          onOpenUsage={(usage) => {
            setOpenHash(null);
            onOpenUsage(usage);
          }}
        />
        <p className="m-0 text-[12px] leading-5 text-muted-foreground">
          {mediaFacts(entry)}
          <br />
          {formatDay(entry.modifiedAt)}
        </p>
        <span className="-ml-2.5 flex flex-col items-start">
          <FileActions entry={entry} library={library} onDeleted={() => setOpenHash(null)} />
        </span>
      </div>
    );
  }

  const controls = selecting ? (
    <>
      <span className="shrink-0 text-[13px] tabular-nums text-foreground">
        {t("media.filesSelected", { count: chosen.length })}
      </span>
      <button
        type="button"
        className={quietButton}
        onClick={() => setSelected(new Set(deletable.map((entry) => entry.contentHash)))}
      >
        {t("media.selectAllCount", { count: deletable.length })}
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <DeleteButton
          count={chosen.length}
          onConfirm={() => {
            library.remove(chosen);
            clear();
          }}
        />
        <button type="button" className={quietButton} onClick={clear}>
          {t("settingsMedia.done")}
        </button>
      </span>
    </>
  ) : (
    <>
      <MediaFilters filter={filter} onChange={onFilterChange} />
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {filter === "unused" && deletable.length > 0 && (
          <DeleteButton
            count={deletable.length}
            label={t("media.deleteAllCount", { count: deletable.length })}
            onConfirm={library.sweep}
          />
        )}
        {deletable.length > 0 && (
          <button type="button" className={quietButton} onClick={() => setPicking(true)}>
            {t("settingsMedia.select")}
          </button>
        )}
      </span>
    </>
  );

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) clear();
      }}
    >
      {headerSlot && createPortal(controls, headerSlot)}
      {entries.length === 0 ? (
        <EmptyMedia library={library} filter={filter} />
      ) : (
        <ul
          aria-label={t("settingsMedia.storedMedia")}
          className="m-0 flex list-none flex-wrap gap-1 px-1 pb-6"
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            tileNeighbour(event)?.focus();
            if (event.key !== "x" || !(event.target instanceof HTMLElement)) return;
            const hash = event.target.dataset.hash;
            if (hash && deletable.some((entry) => entry.contentHash === hash)) toggle(hash);
          }}
        >
          {shown.map((entry) => (
            <WallTile
              key={entry.contentHash}
              entry={entry}
              chosen={selected.has(entry.contentHash)}
              checkShown={selecting || filter === "unused"}
              onToggle={() => toggle(entry.contentHash)}
              onOpen={() => {
                if (selecting && isDeletableMedia(entry)) toggle(entry.contentHash);
                else setOpenHash(entry.contentHash);
              }}
            />
          ))}
          <li aria-hidden="true" className="h-0 flex-[100000_1_0px]" />
        </ul>
      )}
      {more}
      {openHash !== null && (
        <Viewer
          entries={entries}
          hash={openHash}
          onMove={setOpenHash}
          onClose={() => setOpenHash(null)}
          renderDetails={renderDetails}
        />
      )}
    </div>
  );
}

type Props = {
  entry: MediaLibraryEntry;
  chosen: boolean;
  checkShown: boolean;
  onToggle: () => void;
  onOpen: () => void;
};

function WallTile({ entry, chosen, checkShown, onToggle, onOpen }: Props) {
  const t = useT();
  const [measured, setMeasured] = useState(() => measuredRatios.get(entry.contentHash));
  const ratio = mediaRatio(entry, measured);
  const name = mediaDisplayName(entry);
  return (
    <li
      className={cn(
        "group relative overflow-hidden transition-colors duration-150",
        chosen ? "bg-theme-active" : "bg-theme-hover",
      )}
      style={{ flex: `${ratio * 100} 1 calc(${ratio} * ${ROW_HEIGHT})`, aspectRatio: ratio }}
    >
      <button
        type="button"
        data-tile
        data-hash={entry.contentHash}
        aria-label={t("media.openNamed", { name })}
        className={cn(
          "absolute inset-0 block cursor-pointer border-0 bg-transparent p-0 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
          chosen && "scale-90",
        )}
        onClick={onOpen}
      >
        <Picture
          entry={entry}
          className="h-full w-full"
          onMeasure={(next) => {
            measuredRatios.set(entry.contentHash, next);
            setMeasured(next);
          }}
        />
        <span className="pointer-events-none absolute inset-0 flex items-end bg-linear-to-t from-black/60 to-transparent to-45% opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[[data-tile]:focus-visible]:opacity-100 pointer-coarse:hidden">
          <span className="truncate p-2.5 pr-8 text-[12px] text-white">{name}</span>
        </span>
        <span className="pointer-events-none absolute inset-0 bg-white/25 opacity-0 group-has-[[data-tile]:focus-visible]:opacity-100" />
      </button>
      {isDeletableMedia(entry) && (
        <button
          type="button"
          aria-label={t("settingsMedia.selectNamed", { name })}
          aria-pressed={chosen}
          className={cn(
            "absolute top-0 left-0 grid size-10 cursor-pointer place-items-center border-0 bg-transparent p-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:size-11",
            (chosen || checkShown) && "opacity-100",
          )}
          onClick={onToggle}
        >
          <span
            className={cn(
              "grid size-[18px] place-items-center rounded-full border-[1.5px] border-white",
              chosen ? "bg-white text-black" : "bg-black/35 text-transparent",
            )}
          >
            <CheckIcon size={12} />
          </span>
        </button>
      )}
    </li>
  );
}
