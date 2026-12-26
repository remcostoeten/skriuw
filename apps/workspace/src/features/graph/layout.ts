import type { WorkspaceGraphEdge } from "./model";

export type ForceLayout = {
  x: Float64Array;
  y: Float64Array;
  /** Runs one iteration. False once the layout has used all its iterations. */
  step(): boolean;
};

const SPACING = 60;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const GRAVITY = 0.012;

function iterationsFor(nodeCount: number): number {
  return nodeCount > 250 ? 160 : 300;
}

/**
 * @name createForceLayout
 * @description A deterministic Fruchterman-Reingold layout that advances one
 * iteration per `step`, so a caller can spread it over several frames.
 *
 * @example
 * const layout = createForceLayout(graph.nodes.length, graph.edges);
 * while (layout.step()) {}
 */
export function createForceLayout(
  nodeCount: number,
  edges: readonly WorkspaceGraphEdge[],
): ForceLayout {
  const x = new Float64Array(nodeCount);
  const y = new Float64Array(nodeCount);
  const forceX = new Float64Array(nodeCount);
  const forceY = new Float64Array(nodeCount);
  for (let index = 0; index < nodeCount; index += 1) {
    const radius = SPACING * 0.6 * Math.sqrt(index + 0.5);
    x[index] = Math.cos(index * GOLDEN_ANGLE) * radius;
    y[index] = Math.sin(index * GOLDEN_ANGLE) * radius;
  }
  const total = iterationsFor(nodeCount);
  const startHeat = SPACING * Math.max(1, Math.sqrt(nodeCount) / 4);
  let iteration = 0;

  function repel(): void {
    for (let a = 0; a < nodeCount; a += 1) {
      for (let b = a + 1; b < nodeCount; b += 1) {
        const dx = x[a]! - x[b]!;
        const dy = y[a]! - y[b]!;
        const distanceSquared = Math.max(dx * dx + dy * dy, 1);
        const push = (SPACING * SPACING) / distanceSquared;
        forceX[a]! += dx * push;
        forceY[a]! += dy * push;
        forceX[b]! -= dx * push;
        forceY[b]! -= dy * push;
      }
    }
  }

  function attract(): void {
    for (const { source, target } of edges) {
      const dx = x[source]! - x[target]!;
      const dy = y[source]! - y[target]!;
      const pull = Math.sqrt(dx * dx + dy * dy) / SPACING;
      forceX[source]! -= dx * pull;
      forceY[source]! -= dy * pull;
      forceX[target]! += dx * pull;
      forceY[target]! += dy * pull;
    }
  }

  function step(): boolean {
    if (iteration >= total || nodeCount < 2) return false;
    forceX.fill(0);
    forceY.fill(0);
    repel();
    attract();
    const heat = startHeat * (1 - iteration / total) + 1;
    for (let index = 0; index < nodeCount; index += 1) {
      const moveX = forceX[index]! - x[index]! * GRAVITY * SPACING * 0.1;
      const moveY = forceY[index]! - y[index]! * GRAVITY * SPACING * 0.1;
      const length = Math.sqrt(moveX * moveX + moveY * moveY) || 1;
      const limited = Math.min(length, heat);
      x[index]! += (moveX / length) * limited;
      y[index]! += (moveY / length) * limited;
    }
    iteration += 1;
    return iteration < total;
  }

  return { x, y, step };
}

export type GraphBounds = { minX: number; minY: number; width: number; height: number };

/**
 * @name graphBounds
 * @description The padded box around a finished layout, for an SVG `viewBox`.
 *
 * @example
 * const { minX, minY, width, height } = graphBounds(layout.x, layout.y);
 */
export function graphBounds(x: Float64Array, y: Float64Array): GraphBounds {
  let minX = -SPACING;
  let minY = -SPACING;
  let maxX = SPACING;
  let maxY = SPACING;
  for (let index = 0; index < x.length; index += 1) {
    minX = Math.min(minX, x[index]! - SPACING);
    minY = Math.min(minY, y[index]! - SPACING);
    maxX = Math.max(maxX, x[index]! + SPACING);
    maxY = Math.max(maxY, y[index]! + SPACING);
  }
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}
