import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { searchWorkspace } from "@/platform/runtime/commands";
import { preparedEditorDocuments } from "@/features/editor/prepared-documents";
import { scheduleIdle } from "@/shared/scheduling/idle";
import { requestRangeReveal } from "@/features/editor/reveal-controller";
import { openJournalDay } from "@/features/journal/navigation";
import { flushPendingWork } from "@/store/pending-work";
import { SectionChevron, SectionLabel } from "@/shared/ui/section-header";
import { showToast } from "@/shared/ui/toast";
import { activateNote } from "@/features/notes/navigation";
import { commitOperations } from "@/store/commit";
import type {
  DocumentRecord,
  RendererState,
  RendererStore,
} from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import {
  UNLINKED_MENTION_CANDIDATE_LIMIT,
  noteUnlinkedMentionTerm,
  planLinkMentions,
  planUnlinkMentions,
  projectUnlinkedMentions,
  unlinkedMentionKey,
  type LinkedDocument,
  type UnlinkedMention,
} from "../prosemirror/unlinked-mentions";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

const ROWS = 4;
export const SEARCH_DELAY_MS = 250;
const PROJECTION_IDLE_TIMEOUT_MS = 500;
const CACHED_TERMS_PER_SNAPSHOT = 32;
const NO_MENTIONS: readonly UnlinkedMention[] = [];

type Candidates = {
  key: string;
  noteIds: readonly string[];
};

type Projection = {
  key: string;
  mentions: readonly UnlinkedMention[];
};

const hitsByDocuments = new WeakMap<
  ReadonlyMap<string, DocumentRecord>,
  Map<string, readonly string[]>
>();

function cachedHits(
  documents: ReadonlyMap<string, DocumentRecord>,
  term: string,
): readonly string[] | null {
  return hitsByDocuments.get(documents)?.get(term) ?? null;
}

function cacheHits(
  documents: ReadonlyMap<string, DocumentRecord>,
  term: string,
  noteIds: readonly string[],
): void {
  let hits = hitsByDocuments.get(documents);
  if (!hits) {
    hits = new Map();
    hitsByDocuments.set(documents, hits);
  }
  if (hits.size >= CACHED_TERMS_PER_SNAPSHOT) {
    const oldest = hits.keys().next().value;
    if (oldest !== undefined) hits.delete(oldest);
  }
  hits.set(term, noteIds);
}

function selectDocuments(state: RendererState) {
  return state.documents;
}

function selectMetadata(state: RendererState) {
  return state.metadata;
}

function selectSourceNodes(state: RendererState) {
  return state.sourceNodes;
}

function sameMentions(left: readonly UnlinkedMention[], right: readonly UnlinkedMention[]) {
  return (
    left.length === right.length &&
    left.every((mention, index) => {
      const other = right[index]!;
      return (
        unlinkedMentionKey(mention) === unlinkedMentionKey(other) &&
        mention.title === other.title &&
        mention.text === other.text &&
        mention.before === other.before &&
        mention.after === other.after
      );
    })
  );
}

function openMention(store: RendererStore, mention: UnlinkedMention): void {
  requestRangeReveal({
    noteId: mention.noteId,
    blockIndex: mention.blockIndex,
    from: mention.from,
    to: mention.to,
    text: mention.text,
  });
  if (mention.dateKey !== null) {
    openJournalDay(mention.dateKey);
    return;
  }
  activateNote(store, mention.noteId);
}

async function undoLink(
  store: RendererStore,
  committed: Promise<void>,
  linked: readonly LinkedDocument[],
): Promise<void> {
  await committed;
  await flushPendingWork();
  const undo = planUnlinkMentions(store.getState(), linked);
  if (undo.operations.length > 0) {
    await commitOperations(store, undo.operations);
  }
  if (undo.skipped.length > 0) {
    showToast({
      message: t("references.someLinksKept"),
      description: t("references.someLinksKeptDescription"),
    });
  }
}

async function linkMentions(
  store: RendererStore,
  noteId: string,
  mentions: readonly UnlinkedMention[],
): Promise<void> {
  await flushPendingWork();
  const plan = planLinkMentions(store.getState(), noteId, mentions);
  if (plan.operations.length === 0) {
    showToast({
      message: t("references.nothingLinked"),
      description: t("references.mentionChanged"),
    });
    return;
  }
  const committed = commitOperations(store, plan.operations);
  showToast({
    message: t("references.linkedMentions", { count: plan.count }),
    action: {
      label: t("references.undo"),
      run: () => {
        undoLink(store, committed, plan.linked).catch((error) =>
          console.error("unlinked mention undo rejected", error),
        );
      },
    },
  });
  await committed;
}

function MentionRow({
  mention,
  onOpen,
  onLink,
}: {
  mention: UnlinkedMention;
  onOpen: () => void;
  onLink: () => void;
}) {
  const t = useT();
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (
      event.key.toLowerCase() === "l" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      onLink();
    }
  }

  return (
    <div className="group/mention flex items-start gap-1 rounded transition-colors hover:bg-muted/50">
      <button
        type="button"
        data-unlinked-mention
        onClick={onOpen}
        onKeyDown={handleKeyDown}
        aria-keyshortcuts="L"
        aria-label={t("references.openMention", {
          title: mention.title,
          snippet: `${mention.before}${mention.text}${mention.after}`,
        })}
        className="min-w-0 flex-1 cursor-pointer rounded px-2 py-1 text-left focus-visible:outline-none"
      >
        <span className="block truncate text-[13px] text-foreground/80">{mention.title}</span>
        <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {mention.before}
          <mark className="rounded-sm bg-primary/15 px-0.5 text-foreground">{mention.text}</mark>
          {mention.after}
        </span>
      </button>
      <button
        type="button"
        onClick={onLink}
        aria-label={t("references.linkMentionIn", { title: mention.title })}
        title={t("references.linkKey")}
        className="mt-1 shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-muted-foreground pointer-fine:opacity-0 transition-opacity hover:text-foreground pointer-fine:focus-visible:opacity-100 focus-visible:outline-none pointer-fine:group-hover/mention:opacity-100 pointer-fine:mention-focus-within:opacity-100"
      >
        {t("references.link")}
      </button>
    </div>
  );
}

export function UnlinkedMentions({ store, noteId }: { store: RendererStore; noteId: string }) {
  const t = useT();
  const term = useRendererSelector(
    store,
    useCallback((state: RendererState) => noteUnlinkedMentionTerm(state, noteId), [noteId]),
  );
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [open, setOpen] = useState(true);
  const [inView, setInView] = useState(false);
  const [all, setAll] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const focusIndexRef = useRef<number | null>(null);
  const searchKey = `${noteId}\0${term ?? ""}`;
  const hasTerm = term !== null;
  const active = hasTerm && open && inView;

  useEffect(() => {
    const section = sectionRef.current;
    if (!hasTerm || section === null) {
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) {
        setInView(entry.isIntersecting);
      }
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, [hasTerm]);

  useEffect(() => {
    if (!active || term === null) {
      return;
    }
    const documents = store.getState().documents;
    const cached = cachedHits(documents, term);
    if (cached !== null) {
      setCandidates({ key: searchKey, noteIds: cached });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchWorkspace(term, UNLINKED_MENTION_CANDIDATE_LIMIT)
        .then((hits) => {
          const noteIds = hits.map((hit) => hit.noteId);
          cacheHits(documents, term, noteIds);
          if (!cancelled) {
            setCandidates({ key: searchKey, noteIds });
          }
        })
        .catch((error) => {
          console.error("unlinked mention search rejected", error);
          if (!cancelled) {
            setCandidates({ key: searchKey, noteIds: [] });
          }
        });
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, searchKey, store, term]);

  const noteIds = candidates?.key === searchKey ? candidates.noteIds : null;

  useEffect(() => {
    if (!active || noteIds === null) {
      return;
    }
    const candidateIds = noteIds;
    const prepared = preparedEditorDocuments(store);
    let cancelIdle: (() => void) | null = null;

    function project(): void {
      cancelIdle = null;
      const next = projectUnlinkedMentions(store.getState(), noteId, candidateIds, (record) =>
        prepared.documentFor(record),
      );
      setProjection((current) =>
        current?.key === searchKey && sameMentions(current.mentions, next)
          ? current
          : { key: searchKey, mentions: next },
      );
    }

    function schedule(): void {
      cancelIdle?.();
      cancelIdle = scheduleIdle(project, PROJECTION_IDLE_TIMEOUT_MS);
    }

    schedule();
    const unsubscribers = [
      store.subscribe(selectDocuments, schedule),
      store.subscribe(selectMetadata, schedule),
      store.subscribe(selectSourceNodes, schedule),
    ];
    return () => {
      cancelIdle?.();
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    };
  }, [active, noteId, noteIds, searchKey, store]);

  const loaded = projection?.key === searchKey;
  const mentions = loaded ? projection.mentions : NO_MENTIONS;

  useEffect(() => {
    const index = focusIndexRef.current;
    if (index === null) {
      return;
    }
    focusIndexRef.current = null;
    const rows = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-unlinked-mention]");
    if (rows && rows.length > 0) {
      rows[Math.min(index, rows.length - 1)]?.focus();
    }
  }, [mentions]);

  if (term === null) {
    return null;
  }

  function link(targets: readonly UnlinkedMention[], focusIndex: number | null): void {
    focusIndexRef.current = focusIndex;
    linkMentions(store, noteId, targets).catch((error) =>
      console.error("unlinked mention link rejected", error),
    );
  }

  const visible = all ? mentions.length : Math.min(ROWS, mentions.length);

  return (
    <section ref={sectionRef} aria-label={t("references.unlinkedMentions")}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none"
        >
          <SectionChevron open={open} />
          <SectionLabel
            title={t("references.unlinkedMentions")}
            count={loaded ? mentions.length : undefined}
          />
        </button>
        {open && mentions.length > 1 && (
          <button
            type="button"
            onClick={() => link(mentions, 0)}
            aria-label={t("references.linkAllAria", { count: mentions.length, term })}
            className="h-6 shrink-0 cursor-pointer rounded px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none"
          >
            {t("references.linkAll")}
          </button>
        )}
      </div>
      {open && loaded && (
        <div className="pb-1.5 pt-0.5">
          {mentions.length === 0 ? (
            <p className="m-0 px-2 py-1 text-[11px] text-muted-foreground/70">
              {t("references.noUnlinkedMentions")}
            </p>
          ) : (
            <ul ref={listRef} className="m-0 list-none space-y-0.5 p-0">
              {mentions.slice(0, visible).map((mention, index) => (
                <li key={unlinkedMentionKey(mention)}>
                  <MentionRow
                    mention={mention}
                    onOpen={() => openMention(store, mention)}
                    onLink={() => link([mention], index)}
                  />
                </li>
              ))}
            </ul>
          )}
          {mentions.length > ROWS && (
            <button
              type="button"
              aria-expanded={all}
              onClick={() => setAll((value) => !value)}
              className="mt-1 cursor-pointer px-2 text-[11px] text-muted-foreground/70 transition-colors hover:text-foreground"
            >
              {all
                ? t("references.showLess")
                : t("references.showAllMore", { count: mentions.length - ROWS })}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
