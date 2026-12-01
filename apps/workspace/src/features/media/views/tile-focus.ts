import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

/**
 * @name tileNeighbour
 * @description The tile an arrow key should move focus to from the focused
 * tile: the previous or next one, or the closest in the row above or below.
 *
 * @example
 * tileNeighbour(event)?.focus();
 */
export function tileNeighbour(event: ReactKeyboardEvent<HTMLElement>): HTMLElement | null {
  if (!ARROWS.includes(event.key)) return null;
  if (!(event.target instanceof HTMLElement)) return null;
  const from = event.target.closest<HTMLElement>("[data-tile]");
  if (!from) return null;
  event.preventDefault();
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-tile]")];
  const index = tiles.indexOf(from);
  if (event.key === "ArrowLeft") return tiles[index - 1] ?? null;
  if (event.key === "ArrowRight") return tiles[index + 1] ?? null;
  const down = event.key === "ArrowDown";
  const origin = from.getBoundingClientRect();
  const centre = origin.left + origin.width / 2;
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const tile of tiles) {
    const rect = tile.getBoundingClientRect();
    const rows = down ? rect.top - origin.bottom : origin.top - rect.bottom;
    if (rows < -8) continue;
    const score = Math.max(rows, 0) * 100 + Math.abs(rect.left + rect.width / 2 - centre);
    if (score < bestScore) {
      best = tile;
      bestScore = score;
    }
  }
  return best;
}
