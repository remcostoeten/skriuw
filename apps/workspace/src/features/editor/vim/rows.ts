import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import {
  lastCursorIndex,
  lineAbove,
  lineAt,
  lineBelow,
  lineOffset,
  positionAt,
  type VimLine,
} from "./lines";

/** Screen box of the character a cursor index sits on, as the view laid it out. */
export type RowRect = { left: number; top: number; bottom: number };

/** Measures a document position; null when the view has no layout for it. */
export type RowMeasure = (pos: number) => RowRect | null;

export type RowStep = { pos: number; x: number };

/** Cursor indexes, inclusive, of one row the view wrapped a line into. */
export type RowSpan = { start: number; end: number };

/** Measures positions through the view's own layout; null where the view has none. */
export function viewRowMeasure(view: EditorView): RowMeasure {
  return (pos) => {
    try {
      const coords = view.coordsAtPos(pos);
      return { left: coords.left, top: coords.top, bottom: coords.bottom };
    } catch {
      return null;
    }
  };
}

type Row = { line: VimLine; start: number; end: number };

function overlaps(a: RowRect, b: RowRect): boolean {
  return a.top < b.bottom && b.top < a.bottom;
}

function rectAt(measure: RowMeasure, line: VimLine, index: number): RowRect | null {
  return measure(positionAt(line, index));
}

function cachedMeasure(measure: RowMeasure): RowMeasure {
  const cache = new Map<number, RowRect | null>();
  return (pos) => {
    if (cache.has(pos)) return cache.get(pos) ?? null;
    const rect = measure(pos);
    cache.set(pos, rect);
    return rect;
  };
}

function rowEndFrom(
  measure: RowMeasure,
  line: VimLine,
  index: number,
  reference: RowRect,
): number | null {
  const last = lastCursorIndex(line);
  if (index >= last) return last;
  const endRect = rectAt(measure, line, last);
  if (!endRect) return null;
  if (overlaps(endRect, reference)) return last;
  let low = index;
  let high = last - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const rect = rectAt(measure, line, mid);
    if (!rect) return null;
    if (overlaps(rect, reference)) low = mid;
    else high = mid - 1;
  }
  return low;
}

function rowStartFrom(
  measure: RowMeasure,
  line: VimLine,
  index: number,
  reference: RowRect,
): number | null {
  if (index <= 0) return 0;
  const startRect = rectAt(measure, line, 0);
  if (!startRect) return null;
  if (overlaps(startRect, reference)) return 0;
  let low = 1;
  let high = index;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const rect = rectAt(measure, line, mid);
    if (!rect) return null;
    if (overlaps(rect, reference)) high = mid;
    else low = mid + 1;
  }
  return low;
}

function rowStartingAt(measure: RowMeasure, line: VimLine, start: number): Row | null {
  const rect = rectAt(measure, line, start);
  if (!rect) return null;
  const end = rowEndFrom(measure, line, start, rect);
  return end === null ? null : { line, start, end };
}

function rowEndingAt(measure: RowMeasure, line: VimLine, end: number): Row | null {
  const rect = rectAt(measure, line, end);
  if (!rect) return null;
  const start = rowStartFrom(measure, line, end, rect);
  return start === null ? null : { line, start, end };
}

function nextRowAfter(doc: ProseMirrorNode, measure: RowMeasure, row: Row): Row | null {
  if (row.end < lastCursorIndex(row.line)) return rowStartingAt(measure, row.line, row.end + 1);
  const below = lineBelow(doc, row.line);
  return below ? rowStartingAt(measure, below, 0) : null;
}

function prevRowBefore(doc: ProseMirrorNode, measure: RowMeasure, row: Row): Row | null {
  if (row.start > 0) return rowEndingAt(measure, row.line, row.start - 1);
  const above = lineAbove(doc, row.line);
  return above ? rowEndingAt(measure, above, lastCursorIndex(above)) : null;
}

function rowAtIndex(
  measure: RowMeasure,
  line: VimLine,
  index: number,
  reference: RowRect,
): Row | null {
  const start = rowStartFrom(measure, line, index, reference);
  if (start === null) return null;
  const end = rowEndFrom(measure, line, index, reference);
  if (end === null) return null;
  return { line, start, end };
}

/** The last character on the row whose box starts at or before `goalX`; `Infinity` picks the row end. */
function indexNearX(measure: RowMeasure, row: Row, goalX: number): number | null {
  if (!Number.isFinite(goalX)) return goalX > 0 ? row.end : row.start;
  let low = row.start;
  let high = row.end;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const rect = rectAt(measure, row.line, mid);
    if (!rect) return null;
    if (rect.left > goalX) high = mid;
    else low = mid + 1;
  }
  const rect = rectAt(measure, row.line, low);
  if (!rect) return null;
  return rect.left > goalX ? Math.max(row.start, low - 1) : low;
}

/** Returns the wrapped display row containing `pos`, or null when the view has no layout. */
export function displayRowBounds(
  doc: ProseMirrorNode,
  measure: RowMeasure,
  pos: number,
): { line: VimLine; start: number; end: number } | null {
  const line = lineAt(doc, pos);
  if (!line) return null;
  const cached = cachedMeasure(measure);
  const index = Math.min(lineOffset(line, pos), lastCursorIndex(line));
  const reference = rectAt(cached, line, index);
  if (!reference || !(reference.bottom > reference.top)) return null;
  return rowAtIndex(cached, line, index, reference);
}

/**
 * The rows the view wrapped `line` into, in order, read from the boxes of the
 * characters themselves so inline content taller than the line box does not
 * count as extra rows. Null when the view has no layout for the line.
 */
export function rowSpansOfLine(measure: RowMeasure, line: VimLine): RowSpan[] | null {
  const cached = cachedMeasure(measure);
  const last = lastCursorIndex(line);
  const first = rectAt(cached, line, 0);
  const end = rectAt(cached, line, last);
  if (!first || !end) return null;
  if (overlaps(first, end)) return [{ start: 0, end: last }];
  const spans: RowSpan[] = [];
  let start = 0;
  while (start <= last) {
    const row = rowStartingAt(cached, line, start);
    if (!row) return null;
    spans.push({ start: row.start, end: row.end });
    if (row.end >= last) break;
    start = row.end + 1;
  }
  return spans;
}

/**
 * Moves `count` display rows from `pos`, walking the rows the view wrapped a
 * line into before crossing to the neighbouring line, like Vim's `gj`/`gk`.
 * `goalX` is the horizontal position to return to; null takes the cursor's own.
 * Returns null when the view has no layout or the cursor cannot move at all.
 */
export function stepDisplayRow(
  doc: ProseMirrorNode,
  measure: RowMeasure,
  pos: number,
  direction: 1 | -1,
  count: number,
  goalX: number | null,
): RowStep | null {
  const line = lineAt(doc, pos);
  if (!line) return null;
  const cached = cachedMeasure(measure);
  const startIndex = Math.min(lineOffset(line, pos), lastCursorIndex(line));
  const origin = rectAt(cached, line, startIndex);
  if (!origin || !(origin.bottom > origin.top)) return null;
  const x = goalX ?? origin.left;
  let row: Row | null = null;
  let moved = 0;
  for (let remaining = count; remaining > 0; remaining -= 1) {
    let next: Row | null;
    if (row === null) {
      if (direction === 1) {
        const end = rowEndFrom(cached, line, startIndex, origin);
        if (end === null) break;
        next = nextRowAfter(doc, cached, { line, start: startIndex, end });
      } else {
        const start = rowStartFrom(cached, line, startIndex, origin);
        if (start === null) break;
        next = prevRowBefore(doc, cached, { line, start, end: startIndex });
      }
    } else {
      next = direction === 1 ? nextRowAfter(doc, cached, row) : prevRowBefore(doc, cached, row);
    }
    if (!next) break;
    row = next;
    moved += 1;
  }
  if (moved === 0 || !row) return null;
  const index = indexNearX(cached, row, x);
  if (index === null) return null;
  return { pos: positionAt(row.line, index), x };
}
