import { memo, useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@skriuw/shared/helpers/cn";
import type { GraphBounds } from "./layout";
import type { GraphKind, WorkspaceGraph, WorkspaceGraphNode } from "./model";

export type GraphPositions = { x: Float64Array; y: Float64Array; bounds: GraphBounds };

type Props = {
  graph: WorkspaceGraph;
  positions: GraphPositions;
  highlightedId: string | null;
  onHighlight: (id: string | null) => void;
  onOpen: (node: WorkspaceGraphNode) => void;
};

type Camera = { x: number; y: number; scale: number };

const LABEL_ALL_LIMIT = 80;
const TOP_LABELS = 40;
const PAN_STEP = 60;
const ZOOM_STEP = 1.2;
const MIN_SCALE = 0.3;
const MAX_SCALE = 12;
const CLICK_SLOP = 4;

const NODE_CLASS: Record<GraphKind, string> = {
  note: "fill-foreground/70",
  tag: "fill-reference-tag",
  person: "fill-info",
};

function nodeRadius(degree: number): number {
  return Math.min(16, 5 + Math.sqrt(degree) * 1.8);
}

type BodyProps = {
  graph: WorkspaceGraph;
  positions: GraphPositions;
};

const GraphBody = memo(function GraphBody({ graph, positions }: BodyProps) {
  const { x, y } = positions;
  const labelAll = graph.nodes.length <= LABEL_ALL_LIMIT;
  return (
    <>
      <g className="stroke-border" strokeWidth={1}>
        {graph.edges.map((edge) => (
          <line
            key={`${edge.source}-${edge.target}`}
            x1={x[edge.source]}
            y1={y[edge.source]}
            x2={x[edge.target]}
            y2={y[edge.target]}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      {graph.nodes.map((node, index) => (
        <g key={node.id}>
          <circle
            data-node={index}
            cx={x[index]}
            cy={y[index]}
            r={nodeRadius(node.degree)}
            className={cn("cursor-pointer", NODE_CLASS[node.kind])}
          >
            <title>{node.label}</title>
          </circle>
          {(labelAll || index < TOP_LABELS) && (
            <text
              x={x[index]}
              y={y[index]! + nodeRadius(node.degree) + 12}
              textAnchor="middle"
              className="pointer-events-none fill-muted-foreground text-[11px]"
            >
              {node.label.length > 28 ? `${node.label.slice(0, 27)}…` : node.label}
            </text>
          )}
        </g>
      ))}
    </>
  );
});

function nodeIndexFrom(target: EventTarget): number | null {
  if (!(target instanceof Element)) return null;
  const value = target.getAttribute("data-node");
  return value === null ? null : Number(value);
}

export function GraphCanvas({ graph, positions, highlightedId, onHighlight, onOpen }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const drag = useRef<{ pointerId: number; x: number; y: number; moved: number } | null>(null);
  const { bounds } = positions;
  const highlighted = graph.nodes.findIndex((node) => node.id === highlightedId);

  function paint(): void {
    const { x, y, scale } = camera.current;
    worldRef.current?.setAttribute("transform", `translate(${x} ${y}) scale(${scale})`);
  }

  function userPoint(clientX: number, clientY: number) {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const inverse = matrix.inverse();
    return {
      x: inverse.a * clientX + inverse.c * clientY + inverse.e,
      y: inverse.b * clientX + inverse.d * clientY + inverse.f,
    };
  }

  function zoom(factor: number, around: { x: number; y: number }): void {
    const current = camera.current;
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * factor));
    const applied = scale / current.scale;
    camera.current = {
      scale,
      x: around.x - (around.x - current.x) * applied,
      y: around.y - (around.y - current.y) * applied,
    };
    paint();
  }

  function center() {
    return { x: bounds.minX + bounds.width / 2, y: bounds.minY + bounds.height / 2 };
  }

  function reset(): void {
    camera.current = { x: 0, y: 0, scale: 1 };
    paint();
  }

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      zoom(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, userPoint(event.clientX, event.clientY));
    }
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  });

  useEffect(() => {
    reset();
  }, [positions]);

  function onKeyDown(event: ReactKeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = (PAN_STEP * bounds.width) / Math.max(1, svgRef.current?.clientWidth ?? 1);
    if (event.key === "ArrowLeft") camera.current.x += step;
    else if (event.key === "ArrowRight") camera.current.x -= step;
    else if (event.key === "ArrowUp") camera.current.y += step;
    else if (event.key === "ArrowDown") camera.current.y -= step;
    else if (event.key === "+" || event.key === "=") zoom(ZOOM_STEP, center());
    else if (event.key === "-") zoom(1 / ZOOM_STEP, center());
    else if (event.key === "0") reset();
    else return;
    event.preventDefault();
    paint();
  }

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>): void {
    if (event.button !== 0) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
  }

  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>): void {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) {
      const index = nodeIndexFrom(event.target);
      onHighlight(index === null ? null : (graph.nodes[index]?.id ?? null));
      return;
    }
    const from = userPoint(active.x, active.y);
    const to = userPoint(event.clientX, event.clientY);
    active.moved += Math.abs(event.clientX - active.x) + Math.abs(event.clientY - active.y);
    active.x = event.clientX;
    active.y = event.clientY;
    if (active.moved > CLICK_SLOP && !event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    camera.current.x += to.x - from.x;
    camera.current.y += to.y - from.y;
    paint();
  }

  function onPointerUp(event: ReactPointerEvent<SVGSVGElement>): void {
    const active = drag.current;
    drag.current = null;
    if (!active || active.moved > CLICK_SLOP) return;
    const index = nodeIndexFrom(event.target);
    const node = index === null ? undefined : graph.nodes[index];
    if (node) onOpen(node);
  }

  return (
    <svg
      ref={svgRef}
      role="application"
      tabIndex={0}
      aria-label="Workspace graph. Arrow keys move, plus and minus zoom, zero resets. The list beside it opens items."
      viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
      className="size-full cursor-grab touch-none select-none focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <g ref={worldRef}>
        <GraphBody graph={graph} positions={positions} />
        {highlighted >= 0 && (
          <circle
            cx={positions.x[highlighted]}
            cy={positions.y[highlighted]}
            r={nodeRadius(graph.nodes[highlighted]!.degree) + 6}
            fill="none"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            className="pointer-events-none stroke-accent-ink"
          />
        )}
      </g>
    </svg>
  );
}
