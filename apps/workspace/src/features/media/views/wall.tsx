import { useT } from "@/shared/i18n/use-t";
import { useMemo, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { mediaDisplayName, type MediaLibraryEntry } from "@/features/media/media-library-model";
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
  usePaged,
  type MediaViewProps,
} from "./parts";
import { MediaTile } from "./folders";
import { Picture } from "./picture";
import { SelectionControls, SelectionMark, useMediaSelection } from "./selection";
import { quietButton } from "./styles";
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
  const [openHash, setOpenHash] = useState<string | null>(null);
  const entries = useMemo(() => filterMedia(library.entries, filter), [library.entries, filter]);
  const { shown, more } = usePaged(entries);
  const deletable = entries.filter(isDeletableMedia);
  const selection = useMediaSelection(entries);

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

  const controls = selection.selecting ? (
    <SelectionControls library={library} selection={selection} />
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
        {entries.length > 0 && (
          <button type="button" className={quietButton} onClick={selection.start}>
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
        if (event.key === "Escape" && !event.defaultPrevented) selection.clear();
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
            if (hash) selection.toggle(hash);
          }}
        >
          {shown.map((entry) => (
            <WallTile
              key={entry.contentHash}
              entry={entry}
              library={library}
              selection={selection.selected}
              checkShown={selection.selecting || filter === "unused"}
              onToggle={() => selection.toggle(entry.contentHash)}
              onOpen={(event) => {
                if (!selection.pick(event, entries, entry.contentHash)) {
                  setOpenHash(entry.contentHash);
                }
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
  library: MediaViewProps["library"];
  selection: ReadonlySet<string>;
  checkShown: boolean;
  onToggle: () => void;
  onOpen: (event: MouseEvent) => void;
};

function WallTile({ entry, library, selection, checkShown, onToggle, onOpen }: Props) {
  const t = useT();
  const [measured, setMeasured] = useState(() => measuredRatios.get(entry.contentHash));
  const ratio = mediaRatio(entry, measured);
  const name = mediaDisplayName(entry);
  const chosen = selection.has(entry.contentHash);
  return (
    <MediaTile
      library={library}
      contentHash={entry.contentHash}
      selection={selection}
      onToggleSelected={onToggle}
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
        onMouseDown={(event) => {
          if (event.shiftKey) event.preventDefault();
        }}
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
      <button
        type="button"
        aria-label={t("settingsMedia.selectNamed", { name })}
        aria-pressed={chosen}
        className={cn(
          "absolute top-0 left-0 grid size-10 cursor-pointer place-items-center border-0 bg-transparent p-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:size-11",
          chosen || checkShown ? "opacity-100" : "pointer-coarse:hidden",
        )}
        onClick={onToggle}
      >
        <SelectionMark chosen={chosen} />
      </button>
    </MediaTile>
  );
}
