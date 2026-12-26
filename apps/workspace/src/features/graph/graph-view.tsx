import { memo, useCallback, useEffect, useMemo, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { activateReference } from "@/features/references/shell";
import { useT } from "@/shared/i18n/use-t";
import { settingsButton, settingsToggleInput } from "@/shared/ui/settings-controls";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import { GraphCanvas, type GraphPositions } from "./graph-canvas";
import { createForceLayout, graphBounds } from "./layout";
import {
  projectWorkspaceGraph,
  workspaceGraphNotice,
  type WorkspaceGraph,
  type WorkspaceGraphNode,
} from "./model";

const FRAME_BUDGET_MS = 6;

type Props = {
  store: RendererStore;
};

type Drawing = { graph: WorkspaceGraph; positions: GraphPositions };

type ListProps = {
  nodes: readonly WorkspaceGraphNode[];
  onHighlight: (id: string | null) => void;
  onOpen: (node: WorkspaceGraphNode) => void;
};

function moveListFocus(event: ReactKeyboardEvent<HTMLUListElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const next = buttons[buttons.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

const NodeList = memo(function NodeList({ nodes, onHighlight, onOpen }: ListProps) {
  const t = useT();
  return (
    <ul className="m-0 list-none space-y-px p-0" onKeyDown={moveListFocus}>
      {nodes.map((node) => (
        <li key={node.id}>
          <button
            type="button"
            onClick={() => onOpen(node)}
            onFocus={() => onHighlight(node.id)}
            onBlur={() => onHighlight(null)}
            onPointerEnter={() => onHighlight(node.id)}
            onPointerLeave={() => onHighlight(null)}
            className="flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left text-[13px] text-foreground/85 hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1 truncate">{node.label}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {node.degree}
              <span className="sr-only"> {t("graph.linkSuffix", { count: node.degree })}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
});

export function GraphView({ store }: Props) {
  const t = useT();
  const [includeEntities, setIncludeEntities] = useState(true);
  const [snapshot, setSnapshot] = useState(0);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [query, setQuery] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // The graph is a snapshot: it is projected and laid out after the route has
  // painted, in slices, so neither opening nor leaving it waits on the work.
  useEffect(() => {
    let frame = 0;
    const timer = window.setTimeout(() => {
      const graph = projectWorkspaceGraph(store.getState(), { includeEntities });
      const layout = createForceLayout(graph.nodes.length, graph.edges);
      function advance() {
        const startedAt = performance.now();
        while (performance.now() - startedAt < FRAME_BUDGET_MS) {
          if (!layout.step()) {
            const bounds = graphBounds(layout.x, layout.y);
            setDrawing({ graph, positions: { x: layout.x, y: layout.y, bounds } });
            return;
          }
        }
        frame = requestAnimationFrame(advance);
      }
      frame = requestAnimationFrame(advance);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [includeEntities, snapshot, store, t]);

  const openNode = useCallback(
    (node: WorkspaceGraphNode) => activateReference(store, node.kind, node.targetId),
    [store],
  );
  const listed = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const nodes = drawing?.graph.nodes ?? [];
    return needle === ""
      ? nodes
      : nodes.filter((node) => node.label.toLocaleLowerCase().includes(needle));
  }, [drawing, query]);
  const notice = drawing ? workspaceGraphNotice(drawing.graph) : null;

  return (
    <main
      className="col-[2/-1] flex min-h-0 min-w-0 flex-col bg-theme-editor"
      aria-labelledby="graph-title"
    >
      <header
        data-tauri-drag-region
        className="flex h-[52px] flex-none items-center gap-3 border-b border-theme-divider px-5"
      >
        <h1 id="graph-title" className="m-0 text-[15px] font-medium text-foreground">
          {t("graph.title")}
        </h1>
        <p
          aria-live="polite"
          className="m-0 min-w-0 flex-1 truncate text-[12.5px] tabular-nums text-theme-secondary"
        >
          {drawing === null
            ? t("graph.layingOut")
            : `${t("graph.itemCount", { count: drawing.graph.nodes.length })} · ${t("graph.linkCount", { count: drawing.graph.edges.length })}`}
        </p>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[12.5px] text-theme-secondary">
          <input
            type="checkbox"
            role="switch"
            aria-checked={includeEntities}
            className={settingsToggleInput}
            checked={includeEntities}
            onChange={(event) => setIncludeEntities(event.target.checked)}
          />
          {t("graph.tagsAndPeople")}
        </label>
        <button
          type="button"
          className={settingsButton}
          onClick={() => setSnapshot((value) => value + 1)}
        >
          {t("graph.refresh")}
        </button>
        <WindowControlsSlot />
      </header>
      {notice !== null && (
        <p
          role="status"
          className="m-0 flex-none border-b border-theme-divider bg-warning-soft px-5 py-1.5 text-[12.5px] text-foreground"
        >
          {notice}
        </p>
      )}
      <div className="flex min-h-0 flex-1 max-[860px]:flex-col">
        <aside
          aria-label={t("graph.itemsInGraph")}
          className="flex w-[260px] flex-none flex-col border-r border-theme-divider max-[860px]:order-2 max-[860px]:h-[40%] max-[860px]:w-full max-[860px]:border-t max-[860px]:border-r-0"
        >
          <input
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("graph.filterItems")}
            aria-label={t("graph.filterItemsInGraph")}
            className="m-2 h-8 rounded-lg border border-border bg-background px-2.5 text-[12.5px] text-foreground outline-0 placeholder:text-theme-dim focus-visible:border-ring"
          />
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            <NodeList nodes={listed} onHighlight={setHighlightedId} onOpen={openNode} />
            {drawing !== null && listed.length === 0 && (
              <p className="m-0 px-2 py-1 text-[12.5px] text-muted-foreground">
                {t("graph.noMatches")}
              </p>
            )}
          </div>
        </aside>
        <div className="min-h-0 min-w-0 flex-1">
          {drawing !== null && (
            <GraphCanvas
              graph={drawing.graph}
              positions={drawing.positions}
              highlightedId={highlightedId}
              onHighlight={setHighlightedId}
              onOpen={openNode}
            />
          )}
        </div>
      </div>
    </main>
  );
}
