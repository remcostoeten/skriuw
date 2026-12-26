import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useMemo } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { COMPACT_EMPTY_STATE_STYLE, EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { FileTextIcon, FolderIcon } from "@/shared/icons/static";
import { describeSearchFilterProblem } from "@skriuw/renderer-core/search/filter-resolution";
import { planWorkspaceSearch } from "@skriuw/renderer-core/search/search-plan";
import { activeSpaceId, spaceIds } from "@skriuw/renderer-core/store/tree-view";
import type { NodeRecord, RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { searchSidebarNodes, searchSpaces, type SidebarSearchResults as Matches } from "./match";
import { cn } from "@skriuw/shared/helpers/cn";
import { sectionLabelClass } from "@/shared/ui/section-header";

const MAX_SEARCH_RESULTS_PER_TYPE = 10;

function selectNodes(state: RendererState) {
  return state.nodes;
}

function selectNodeOrder(state: RendererState) {
  return state.nodeOrder;
}

function selectActiveNoteId(state: RendererState) {
  return state.activeNoteId;
}

function selectIncomingReferences(state: RendererState) {
  return state.incomingReferences;
}

type Props = {
  ref: React.Ref<HTMLDivElement>;
  store: RendererStore;
  query: string;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onBlur: (event: React.FocusEvent) => void;
  onFolderSelect: (id: string) => void;
  onNoteSelect: (id: string) => void;
};

export function SidebarSearchResults({
  ref,
  store,
  query,
  onKeyDown,
  onBlur,
  onFolderSelect,
  onNoteSelect,
}: Props) {
  const t = useT();
  const nodes = useRendererSelector(store, selectNodes);
  const nodeOrder = useRendererSelector(store, selectNodeOrder);
  const activeNoteId = useRendererSelector(store, selectActiveNoteId);
  const incomingReferences = useRendererSelector(store, selectIncomingReferences);
  const spaces = useRendererSelector(store, spaceIds);
  const spaceId = useRendererSelector(store, activeSpaceId);
  const plan = useMemo(
    () => planWorkspaceSearch(store.getState(), query, MAX_SEARCH_RESULTS_PER_TYPE),
    [store, query, nodes, incomingReferences],
  );
  const results = useMemo(
    () =>
      plan.status === "blocked"
        ? { folders: [], notes: [], folderTotal: 0, noteTotal: 0 }
        : searchSidebarNodes(
            nodes,
            nodeOrder,
            plan.text,
            MAX_SEARCH_RESULTS_PER_TYPE,
            plan.allowedNoteIds,
          ),
    [nodes, nodeOrder, plan],
  );
  const notice = plan.resolution.problems.map(describeSearchFilterProblem).join(" ");
  const groups = useMemo(
    () =>
      plan.status === "blocked" || spaces.length === 0
        ? []
        : searchSpaces(
            store.getState(),
            plan.text,
            MAX_SEARCH_RESULTS_PER_TYPE,
            plan.allowedNoteIds,
          ),
    [store, nodes, spaces, spaceId, plan],
  );
  const hasResults = results.folderTotal > 0 || results.noteTotal > 0;
  return (
    <div
      ref={ref}
      className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      role="region"
      aria-label={t("sidebar.searchResults")}
    >
      {hasResults ? (
        <div className="flex flex-col gap-3">
          {groups.map(({ spaceId, results }) => (
            <SpaceResults
              key={spaceId ?? "none"}
              title={spaceId === null ? t("sidebar.noSpace") : (nodes.get(spaceId)?.title ?? "")}
              homeTitle={(node) => folderTitle(nodes, node, spaceId)}
              results={results}
              activeNoteId={activeNoteId}
              onFolderSelect={onFolderSelect}
              onNoteSelect={onNoteSelect}
            />
          ))}
          {groups.length === 0 && (
            <PlainResults
              results={results}
              activeNoteId={activeNoteId}
              onFolderSelect={onFolderSelect}
              onNoteSelect={onNoteSelect}
            />
          )}
        </div>
      ) : (
        <EmptyState
          colors={EMPTY_STATE_COLORS}
          style={COMPACT_EMPTY_STATE_STYLE}
          role="status"
          title={notice || t("sidebar.noMatchingTitles")}
          description={notice ? t("sidebar.filterHint") : t("sidebar.tryOtherName")}
        />
      )}
    </div>
  );
}

/** The folder a match sits in, or where the sidebar lists it when it has none. */
function folderTitle(
  nodes: RendererState["nodes"],
  node: NodeRecord,
  spaceId: string | null,
): string {
  if (node.parentId !== null && node.parentId !== spaceId) {
    return nodes.get(node.parentId)?.title ?? "";
  }
  return node.kind === "note" ? t("sidebar.inbox") : "";
}

type RowsProps = {
  results: Matches;
  activeNoteId: string | null;
  homeTitle?: (node: NodeRecord) => string;
  onFolderSelect: (id: string) => void;
  onNoteSelect: (id: string) => void;
};

function SpaceResults({ title, results, ...rows }: RowsProps & { title: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className={cn("truncate px-2 pb-1", sectionLabelClass)}>{title}</p>
      {results.folders.map((node) => (
        <ResultRow key={node.id} node={node} {...rows} />
      ))}
      <MoreMatches total={results.folderTotal} shown={results.folders.length} noun="folders" />
      {results.notes.map((node) => (
        <ResultRow key={node.id} node={node} {...rows} />
      ))}
      <MoreMatches total={results.noteTotal} shown={results.notes.length} noun="notes" />
    </div>
  );
}

function PlainResults({ results, ...rows }: RowsProps) {
  const t = useT();
  const sections = [
    {
      label: t("sidebar.folders"),
      noun: "folders",
      nodes: results.folders,
      total: results.folderTotal,
    },
    { label: t("sidebar.notes"), noun: "notes", nodes: results.notes, total: results.noteTotal },
  ];
  return sections.map(
    ({ label, noun, nodes, total }) =>
      nodes.length > 0 && (
        <div key={label} className="flex flex-col gap-0.5">
          <p className={cn("px-2 pb-1", sectionLabelClass)}>{label}</p>
          {nodes.map((node) => (
            <ResultRow key={node.id} node={node} {...rows} />
          ))}
          <MoreMatches total={total} shown={nodes.length} noun={noun} />
        </div>
      ),
  );
}

type MoreMatchesProps = { total: number; shown: number; noun: string };

function MoreMatches({ total, shown, noun }: MoreMatchesProps) {
  const t = useT();
  const message = noun === "folders" ? "sidebar.moreFolders" : "sidebar.moreNotes";
  return total > shown ? (
    <p className="px-2 pt-1 text-[10px] text-muted-foreground">
      {t(message, { count: total - shown })}
    </p>
  ) : null;
}

type ResultRowProps = Omit<RowsProps, "results"> & { node: NodeRecord };

function ResultRow({
  node,
  activeNoteId,
  homeTitle,
  onFolderSelect,
  onNoteSelect,
}: ResultRowProps) {
  const isActive = node.id === activeNoteId;
  const Icon = node.kind === "folder" ? FolderIcon : FileTextIcon;
  const home = homeTitle?.(node) ?? "";
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => (node.kind === "folder" ? onFolderSelect(node.id) : onNoteSelect(node.id))}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex h-7 w-full items-center gap-1.5 rounded-md border border-transparent px-2 text-left text-[12.5px] font-medium transition-colors pointer-coarse:h-11",
        isActive
          ? "bg-muted text-foreground"
          : "text-foreground/70 hover:bg-muted hover:text-foreground/88",
      )}
    >
      <Icon size={14} className="shrink-0 text-muted-foreground/70" />
      <span className="truncate">{node.title}</span>
      {home !== "" && (
        <span className="ml-auto max-w-[45%] shrink-0 truncate pl-1.5 text-[11px] font-normal text-theme-dim">
          {home}
        </span>
      )}
    </button>
  );
}
