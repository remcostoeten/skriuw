import { useT } from "@/shared/i18n/use-t";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { mediaDisplayName, type MediaLibraryEntry } from "@/features/media/media-library-model";
import { formatSizeBytes } from "@/shared/format/bytes";
import { AppIcon } from "@/shared/icons/app-icon";
import { cn } from "@skriuw/shared/helpers/cn";
import { countFiles, filterMedia, hashRange, isDeletableMedia, mediaFacts } from "./model";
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
  type OpenUsage,
} from "./parts";
import { FolderPicker, MediaTile } from "./folders";
import { Picture, useMediaUrl } from "./picture";
import { quietButton } from "./styles";
import { tileNeighbour } from "./tile-focus";
import { Viewer } from "./viewer";

const SUMMARY_PICTURES = 9;

export function DeskView({
  library,
  filter,
  onFilterChange,
  onOpenUsage,
  headerSlot,
}: MediaViewProps) {
  const t = useT();
  const entries = useMemo(() => filterMedia(library.entries, filter), [library.entries, filter]);
  const { shown, more } = usePaged(entries);
  const [selected, setSelected] = useState<readonly string[]>(() =>
    entries.slice(0, 1).map((entry) => entry.contentHash),
  );
  const [anchor, setAnchor] = useState<string | null>(selected[0] ?? null);
  const [picking, setPicking] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const [fullHash, setFullHash] = useState<string | null>(null);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const chosen = entries.filter((entry) => selectedSet.has(entry.contentHash));
  const tabStop = shown.some((entry) => entry.contentHash === anchor)
    ? anchor
    : shown[0]?.contentHash;

  function selectOne(hash: string): void {
    setSelected([hash]);
    setAnchor(hash);
  }

  function toggle(hash: string): void {
    setSelected((current) =>
      current.includes(hash) ? current.filter((other) => other !== hash) : [...current, hash],
    );
    setAnchor(hash);
  }

  function selectAll(): void {
    setSelected(entries.map((entry) => entry.contentHash));
  }

  function changeFilter(next: typeof filter): void {
    const first = filterMedia(library.entries, next)[0];
    onFilterChange(next);
    setSelected(first ? [first.contentHash] : []);
    setAnchor(first?.contentHash ?? null);
    setPicking(false);
  }

  const controls = (
    <>
      <MediaFilters filter={filter} onChange={changeFilter} />
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {picking && (
          <button type="button" className={quietButton} onClick={selectAll}>
            {t("media.selectAll")}
          </button>
        )}
        {picking && chosen.length > 0 && (
          <button
            type="button"
            className={cn(quietButton, "min-[900px]:hidden")}
            onClick={() => setCompactOpen(true)}
          >
            {t("media.reviewCount", { count: chosen.length })}
          </button>
        )}
        <button
          type="button"
          aria-pressed={picking}
          className={quietButton}
          onClick={() => {
            setPicking(!picking);
            setSelected(picking ? selected.slice(0, 1) : []);
          }}
        >
          {picking ? t("settingsMedia.done") : t("settingsMedia.select")}
        </button>
      </span>
    </>
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      {headerSlot && createPortal(controls, headerSlot)}
      <div className="min-w-0 flex-1 overflow-y-auto px-2.5 pb-6 max-[899px]:px-1.5">
        {entries.length === 0 ? (
          <EmptyMedia library={library} filter={filter} />
        ) : (
          <ul
            aria-label={t("settingsMedia.storedMedia")}
            className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(116px,1fr))] p-0"
            onKeyDown={(event) => {
              if (event.altKey) return;
              if (event.ctrlKey || event.metaKey) {
                if (event.key.toLowerCase() !== "a") return;
                event.preventDefault();
                selectAll();
                return;
              }
              if (event.key === " " && event.target instanceof HTMLElement) {
                const hash = event.target.dataset.hash;
                if (!hash) return;
                event.preventDefault();
                setFullHash(hash);
                return;
              }
              const next = tileNeighbour(event);
              const hash = next?.dataset.hash;
              if (!next || !hash) return;
              next.focus();
              if (event.shiftKey) setSelected(hashRange(entries, anchor, hash));
              else if (picking) setAnchor(hash);
              else selectOne(hash);
            }}
          >
            {shown.map((entry) => {
              const active = selectedSet.has(entry.contentHash);
              return (
                <MediaTile
                  key={entry.contentHash}
                  library={library}
                  contentHash={entry.contentHash}
                  selection={selectedSet}
                  onToggleSelected={() => {
                    setPicking(true);
                    toggle(entry.contentHash);
                  }}
                >
                  <button
                    type="button"
                    data-tile
                    data-hash={entry.contentHash}
                    tabIndex={entry.contentHash === tabStop ? 0 : -1}
                    aria-pressed={active}
                    aria-label={mediaDisplayName(entry)}
                    className={cn(
                      "block aspect-square w-full cursor-pointer rounded-lg border-0 p-1.5 transition-colors duration-150",
                      active ? "bg-theme-active" : "bg-transparent hover:bg-theme-hover",
                    )}
                    onClick={(event) => {
                      if (event.shiftKey) {
                        setSelected(hashRange(entries, anchor, entry.contentHash));
                      } else if (picking || event.ctrlKey || event.metaKey) {
                        toggle(entry.contentHash);
                      } else {
                        selectOne(entry.contentHash);
                        setCompactOpen(true);
                      }
                    }}
                    onDoubleClick={() => !picking && setFullHash(entry.contentHash)}
                  >
                    <Picture entry={entry} className="h-full w-full rounded-md" />
                  </button>
                </MediaTile>
              );
            })}
          </ul>
        )}
        {more}
      </div>
      <aside
        aria-label={t("media.inspector")}
        className={cn(
          "w-[340px] shrink-0 overflow-y-auto border-l border-theme-divider bg-card px-5 pt-4 pb-6",
          "max-[899px]:absolute max-[899px]:inset-0 max-[899px]:z-10 max-[899px]:w-auto max-[899px]:border-0 max-[899px]:bg-theme-editor",
          !compactOpen && "max-[899px]:hidden",
        )}
      >
        <button
          type="button"
          className={cn(quietButton, "mb-2 -ml-2.5 min-[900px]:hidden")}
          onClick={() => setCompactOpen(false)}
        >
          <AppIcon name="back" size={16} />
          {t("settingsMedia.media")}
        </button>
        {chosen.length > 1 || (picking && chosen.length === 0) ? (
          <ManyInspector
            entries={chosen}
            library={library}
            onDeleted={() => {
              setSelected([]);
              setPicking(false);
              setCompactOpen(false);
            }}
          />
        ) : chosen[0] ? (
          <OneInspector
            key={chosen[0].contentHash}
            entry={chosen[0]}
            library={library}
            onOpenUsage={onOpenUsage}
            onFull={setFullHash}
            onDeleted={() => setCompactOpen(false)}
          />
        ) : (
          <p className="m-0 text-[13px] text-muted-foreground">{t("media.selectAFile")}</p>
        )}
      </aside>
      {fullHash !== null && (
        <Viewer
          entries={entries}
          hash={fullHash}
          onMove={(hash) => {
            selectOne(hash);
            setFullHash(hash);
          }}
          onClose={() => setFullHash(null)}
        />
      )}
    </div>
  );
}

type OneInspectorProps = {
  entry: MediaLibraryEntry;
  library: MediaViewProps["library"];
  onOpenUsage: OpenUsage;
  onFull: (hash: string) => void;
  onDeleted: () => void;
};

function OneInspector({ entry, library, onOpenUsage, onFull, onDeleted }: OneInspectorProps) {
  const t = useT();
  return (
    <div className="flex flex-col gap-5">
      <button
        type="button"
        aria-label={t("media.viewFullSize")}
        className="grid h-60 w-full cursor-zoom-in grid-rows-[minmax(0,1fr)] place-items-center rounded-md border-0 bg-transparent p-0"
        onClick={() => onFull(entry.contentHash)}
      >
        <InspectorPicture entry={entry} />
      </button>
      <NameAndAlt entry={entry} library={library} nameClass="text-[17px]" />
      <section>
        <h2 className="m-0 mb-1 text-[12px] font-normal text-muted-foreground">
          {entry.usages.length > 0 ? t("media.usedIn") : t("settingsMedia.notUsed")}
        </h2>
        <UsageLinks entry={entry} onOpenUsage={onOpenUsage} />
      </section>
      <p className="m-0 text-[12px] leading-5 text-muted-foreground">
        {mediaFacts(entry)}
        <br />
        {formatDay(entry.modifiedAt)}
      </p>
      <span className="-mx-2.5 flex flex-col items-start">
        <FileActions entry={entry} library={library} onDeleted={onDeleted} />
      </span>
    </div>
  );
}

function InspectorPicture({ entry }: { entry: MediaLibraryEntry }) {
  const { url } = useMediaUrl(entry, true);
  if (url === null || entry.missingBlob || !entry.mimeType.startsWith("image/")) {
    return <Picture entry={entry} className="h-full w-full rounded-md" />;
  }
  return (
    <img
      src={url}
      alt={entry.alt || mediaDisplayName(entry)}
      className="max-h-full max-w-full rounded-md object-contain"
      draggable={false}
    />
  );
}

type ManyInspectorProps = {
  entries: readonly MediaLibraryEntry[];
  library: MediaViewProps["library"];
  onDeleted: () => void;
};

function ManyInspector({ entries, library, onDeleted }: ManyInspectorProps) {
  const t = useT();
  const unused = entries.filter(isDeletableMedia);
  const kept = entries.length - unused.length;
  const size = entries.reduce((total, entry) => total + entry.byteSize, 0);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex h-60 flex-wrap content-center justify-center gap-1.5 overflow-hidden">
        {entries.slice(0, SUMMARY_PICTURES).map((entry) => (
          <Picture key={entry.contentHash} entry={entry} className="size-[72px] rounded-md" />
        ))}
      </div>
      <div>
        <p className="m-0 text-[17px] font-medium text-foreground">
          {entries.length === 0 ? t("media.nothingSelected") : countFiles(entries.length)}
        </p>
        <p className="m-0 mt-1 text-[13px] leading-5 text-muted-foreground">
          {entries.length === 0
            ? t("media.pickFiles")
            : t("media.totalSize", { size: formatSizeBytes(size) })}
          {kept > 0 && ` ${t("media.onlyUnusedDeletable")}`}
        </p>
      </div>
      {entries.length > 0 && (
        <span className="-mx-2.5 flex flex-col items-start">
          <FolderPicker
            library={library}
            contentHashes={entries.map((entry) => entry.contentHash)}
          />
        </span>
      )}
      {unused.length > 0 && (
        <span className="-mx-2.5 flex items-start">
          <DeleteButton
            count={unused.length}
            label={t("settingsMedia.deleteUnused", { count: unused.length })}
            onConfirm={() => {
              library.remove(unused);
              onDeleted();
            }}
          />
        </span>
      )}
    </div>
  );
}
