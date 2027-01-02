import { useT } from "@/shared/i18n/use-t";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { mediaDisplayName, type MediaLibraryEntry } from "@/features/media/media-library-model";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  JOURNAL_GROUP_ID,
  countFiles,
  groupMediaByNote,
  isDeletableMedia,
  mediaFacts,
  mediaRatio,
} from "./model";
import {
  DeleteButton,
  EmptyMedia,
  FileActions,
  NameAndAlt,
  UsageLinks,
  formatDay,
  usePaged,
  type MediaViewProps,
  type OpenUsage,
} from "./parts";
import { MediaTile } from "./folders";
import { Picture } from "./picture";
import {
  SelectionControls,
  SelectionMark,
  useMediaSelection,
  type MediaSelection,
} from "./selection";
import { quietButton } from "./styles";
import { tileNeighbour } from "./tile-focus";
import { Viewer } from "./viewer";

const UNUSED_GROUP_ID = "unused";
const GROUP_PAGE_SIZE = 12;
const STRIP_PAGE_SIZE = 60;

type Shown = {
  group: string;
  hash: string;
};

export function ContextView({ library, onOpenUsage, headerSlot }: MediaViewProps) {
  const t = useT();
  const groups = useMemo(() => groupMediaByNote(library.entries), [library.entries]);
  const unused = useMemo(
    () => library.entries.filter((entry) => entry.usages.length === 0),
    [library.entries],
  );
  const deletable = unused.filter(isDeletableMedia);
  const page = usePaged(groups, GROUP_PAGE_SIZE);
  const [allGroups, setAllGroups] = useState(false);
  const [jumps, setJumps] = useState(0);
  const [open, setOpen] = useState<Shown | null>(null);
  const [full, setFull] = useState<Shown | null>(null);
  const [marked, setMarked] = useState<ReadonlySet<string> | null>(null);
  const unusedRef = useRef<HTMLElement>(null);
  const selection = useMediaSelection(library.entries);
  const shownGroups = allGroups ? groups : page.shown;
  const markedEntries = deletable.filter((entry) => marked?.has(entry.contentHash));
  const fullEntries =
    full?.group === UNUSED_GROUP_ID
      ? unused
      : (groups.find((group) => group.id === full?.group)?.entries ?? []);

  useEffect(() => {
    if (jumps > 0) unusedRef.current?.scrollIntoView({ block: "start" });
  }, [jumps]);

  function pick(
    group: string,
    ordered: readonly MediaLibraryEntry[],
    entry: MediaLibraryEntry,
    event: MouseEvent,
  ): void {
    if (group === UNUSED_GROUP_ID && marked) {
      if (!isDeletableMedia(entry)) return;
      const next = new Set(marked);
      if (!next.delete(entry.contentHash)) next.add(entry.contentHash);
      setMarked(next);
      return;
    }
    if (selection.pick(event, ordered, entry.contentHash)) {
      setOpen(null);
      setMarked(null);
      return;
    }
    const same = open?.group === group && open.hash === entry.contentHash;
    setOpen(same ? null : { group, hash: entry.contentHash });
  }

  function toggleSelected(hash: string): void {
    setOpen(null);
    setMarked(null);
    selection.toggle(hash);
  }

  const strip = {
    library,
    selection,
    onToggleSelected: toggleSelected,
    onOpenUsage,
    open,
    onPick: pick,
    onFull: setFull,
  };
  const controls = selection.selecting ? (
    <SelectionControls library={library} selection={selection} />
  ) : (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      {unused.length > 0 && (
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            setAllGroups(true);
            setJumps((count) => count + 1);
          }}
        >
          {t("media.unusedCount", { count: unused.length })}
        </button>
      )}
      {library.entries.length > 0 && (
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            setOpen(null);
            setMarked(null);
            selection.start();
          }}
        >
          {t("settingsMedia.select")}
        </button>
      )}
    </span>
  );

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          setOpen(null);
          setMarked(null);
          selection.clear();
        }
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        tileNeighbour(event)?.focus();
      }}
    >
      {headerSlot && createPortal(controls, headerSlot)}
      <div className="mx-auto max-w-[1180px] px-8 pb-10 max-[899px]:px-4">
        {library.entries.length === 0 && <EmptyMedia library={library} />}
        {shownGroups.map(({ id, usage, entries }) => (
          <Section
            key={id}
            label={id === JOURNAL_GROUP_ID ? t("settingsMedia.journal") : usage.title}
            count={entries.length}
            heading={
              id === JOURNAL_GROUP_ID ? (
                t("settingsMedia.journal")
              ) : (
                <button
                  type="button"
                  className="-mx-2 cursor-pointer rounded-md border-0 bg-transparent px-2 py-1 text-left text-[15px] leading-5 text-foreground transition-colors duration-150 hover:bg-theme-hover pointer-coarse:min-h-11"
                  onClick={() => onOpenUsage(usage)}
                >
                  {usage.title || t("settingsMedia.untitledNote")}
                </button>
              )
            }
          >
            <Strip group={id} entries={entries} marked={null} {...strip} />
          </Section>
        ))}
        {!allGroups && page.more}
        {unused.length > 0 && (
          <Section
            sectionRef={unusedRef}
            label={t("media.notInAnyNote")}
            count={unused.length}
            heading={t("media.notInAnyNote")}
            aside={
              deletable.length > 0 && (
                <button
                  type="button"
                  className={cn(quietButton, "mt-2 -ml-2.5")}
                  onClick={() => {
                    setOpen(null);
                    selection.clear();
                    setMarked(
                      marked === null ? new Set(deletable.map((entry) => entry.contentHash)) : null,
                    );
                  }}
                >
                  {marked === null ? t("media.cleanUp") : t("common.cancel")}
                </button>
              )
            }
          >
            <Strip group={UNUSED_GROUP_ID} entries={unused} marked={marked} {...strip} />
            {marked !== null && (
              <div className="mt-3 flex min-h-8 items-center gap-2">
                <span className="mr-auto text-[13px] text-muted-foreground" role="status">
                  {markedEntries.length === 0
                    ? t("media.nothingWillBeDeleted")
                    : t("media.willBeDeleted", { count: markedEntries.length })}
                </span>
                <DeleteButton
                  count={markedEntries.length}
                  label={t("settingsMedia.deleteCount", { count: markedEntries.length })}
                  onConfirm={() => {
                    library.remove(markedEntries);
                    setMarked(null);
                  }}
                />
              </div>
            )}
          </Section>
        )}
      </div>
      {full && (
        <Viewer
          entries={fullEntries}
          hash={full.hash}
          onMove={(hash) => {
            setFull({ ...full, hash });
            setOpen({ ...full, hash });
          }}
          onClose={() => setFull(null)}
        />
      )}
    </div>
  );
}

type SectionProps = {
  label: string;
  count: number;
  heading: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  sectionRef?: Ref<HTMLElement>;
};

function Section({ label, count, heading, aside, children, sectionRef }: SectionProps) {
  return (
    <section
      ref={sectionRef}
      aria-label={label}
      className="grid grid-cols-[200px_minmax(0,1fr)] gap-x-8 py-6 max-[899px]:grid-cols-1 max-[899px]:gap-y-2"
    >
      <div className="self-start min-[900px]:sticky min-[900px]:top-6">
        <h2 className="m-0 text-[15px] leading-7 font-normal text-foreground">{heading}</h2>
        <p className="m-0 text-[12px] text-muted-foreground">{countFiles(count)}</p>
        {aside}
      </div>
      <div>{children}</div>
    </section>
  );
}

type StripProps = {
  group: string;
  entries: readonly MediaLibraryEntry[];
  marked: ReadonlySet<string> | null;
  open: Shown | null;
  library: MediaViewProps["library"];
  selection: MediaSelection;
  onToggleSelected: (hash: string) => void;
  onOpenUsage: OpenUsage;
  onPick: (
    group: string,
    ordered: readonly MediaLibraryEntry[],
    entry: MediaLibraryEntry,
    event: MouseEvent,
  ) => void;
  onFull: (shown: Shown) => void;
};

function Strip({
  group,
  entries,
  marked,
  open,
  library,
  selection,
  onToggleSelected,
  onOpenUsage,
  onPick,
  onFull,
}: StripProps) {
  const t = useT();
  const [limit, setLimit] = useState(STRIP_PAGE_SIZE);
  const shown = entries.slice(0, limit);
  const detailsRef = useRef<HTMLDivElement>(null);
  const current =
    open?.group === group ? entries.find((entry) => entry.contentHash === open.hash) : undefined;
  const currentHash = current?.contentHash;

  useEffect(() => {
    if (currentHash) detailsRef.current?.scrollIntoView({ block: "nearest" });
  }, [currentHash]);

  return (
    <div>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {shown.map((entry) => {
          const active = entry.contentHash === currentHash;
          const dimmed = marked ? marked.has(entry.contentHash) : current !== undefined && !active;
          const selected = selection.selected.has(entry.contentHash);
          return (
            <MediaTile
              key={entry.contentHash}
              library={library}
              contentHash={entry.contentHash}
              selection={selection.selected}
              onToggleSelected={() => onToggleSelected(entry.contentHash)}
              className="relative max-w-full"
            >
              <button
                type="button"
                data-tile
                aria-label={mediaDisplayName(entry)}
                aria-expanded={marked || selection.selecting ? undefined : active}
                aria-pressed={
                  marked
                    ? marked.has(entry.contentHash)
                    : selection.selecting
                      ? selected
                      : undefined
                }
                className="group relative block h-[148px] max-w-full cursor-pointer overflow-hidden rounded-md border-0 bg-theme-hover p-0"
                style={{ aspectRatio: mediaRatio(entry) }}
                onMouseDown={(event) => {
                  if (event.shiftKey) event.preventDefault();
                }}
                onClick={(event) => onPick(group, entries, entry, event)}
                onDoubleClick={() =>
                  !marked && !selection.selecting && onFull({ group, hash: entry.contentHash })
                }
              >
                <Picture
                  entry={entry}
                  className={cn(
                    "h-full w-full transition-opacity duration-150 group-hover:opacity-90 group-focus-visible:opacity-70",
                    dimmed && "opacity-35 group-hover:opacity-60 group-focus-visible:opacity-60",
                  )}
                />
              </button>
              {selection.selecting && (
                <span className="pointer-events-none absolute top-2 left-2">
                  <SelectionMark chosen={selected} />
                </span>
              )}
            </MediaTile>
          );
        })}
      </ul>
      {entries.length > limit && (
        <button
          type="button"
          className={cn(quietButton, "mt-2 -ml-2.5")}
          onClick={() => setLimit((current) => current + STRIP_PAGE_SIZE)}
        >
          {t("media.showMore", { count: Math.min(STRIP_PAGE_SIZE, entries.length - limit) })}
        </button>
      )}
      {current && (
        <div
          ref={detailsRef}
          className="grid scroll-mb-6 grid-cols-[minmax(0,1fr)_minmax(0,260px)] gap-x-10 gap-y-3 pt-4 max-[899px]:grid-cols-1"
        >
          <div className="px-2">
            <NameAndAlt entry={current} library={library} />
            <p className="m-0 mt-1 text-[12px] leading-5 text-muted-foreground">
              {mediaFacts(current)}, {formatDay(current.modifiedAt)}
            </p>
            <span className="mt-1 -ml-2.5 flex flex-wrap items-center">
              <button
                type="button"
                className={quietButton}
                onClick={() => onFull({ group, hash: current.contentHash })}
              >
                {t("media.viewFullSize")}
              </button>
              <FileActions entry={current} library={library} />
            </span>
          </div>
          {current.usages.length > 0 && (
            <div className="px-2">
              <p className="m-0 flex h-8 items-center text-[12px] text-muted-foreground">
                {t("media.usedIn")}
              </p>
              <UsageLinks entry={current} onOpenUsage={onOpenUsage} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
