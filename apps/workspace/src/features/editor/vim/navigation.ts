import {
  type EditorSearchTarget,
  buildRegex,
  getSearchState,
  goToMatch,
  setSearch,
} from "../search/plugin";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { lineAt, positionAt } from "./lines";
import { enterVisual } from "./modes";
import {
  type MotionContext,
  type MotionTarget,
  type SearchRequest,
  resolveMotion,
  resolveTextObject,
} from "./motions";
import type { VimMotion } from "./parser";
import { displayRowBounds, stepDisplayRow, viewRowMeasure } from "./rows";
import {
  type VimContext,
  type VimMeta,
  cursorOf,
  dispatchCursor,
  mode,
  pluginState,
  shared,
} from "./state";
import { firstNonBlank } from "./text";

const ROW_DOWN_KEYS = new Set(["j", "gj", "<Down>"]);

const ROW_UP_KEYS = new Set(["k", "gk", "<Up>"]);

const JUMP_MOTION_KEYS = new Set(["gg", "G", "H", "M", "L", "{", "}", "%", "*", "#", "n", "N"]);

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  let current = element?.parentElement ?? null;
  while (current) {
    const style = getComputedStyle(current);
    if (/(auto|scroll)/.test(style.overflowY)) return current;
    current = current.parentElement;
  }
  return null;
}

export function recordJump(ctx: VimContext, pos: number): void {
  const { session } = ctx;
  session.lastJumpPos = pos;
  if (session.jumpIndex < session.jumpList.length) {
    session.jumpList.length = session.jumpIndex;
  }
  if (session.jumpList[session.jumpList.length - 1] !== pos) {
    session.jumpList.push(pos);
    if (session.jumpList.length > 50) session.jumpList.shift();
  }
  session.jumpIndex = session.jumpList.length;
}

export function jumpListStep(
  ctx: VimContext,
  view: EditorView,
  direction: -1 | 1,
  count: number,
): void {
  const { session } = ctx;
  if (session.jumpList.length === 0) return;
  const cursor = view.state.selection.head;
  if (direction === -1) {
    if (session.jumpIndex === session.jumpList.length) {
      if (session.jumpList[session.jumpList.length - 1] !== cursor) {
        session.jumpList.push(cursor);
        if (session.jumpList.length > 50) session.jumpList.shift();
        session.jumpIndex = session.jumpList.length - 1;
      }
    }
    const nextIndex = Math.max(0, session.jumpIndex - count);
    if (nextIndex === session.jumpIndex) return;
    session.jumpIndex = nextIndex;
    const targetPos = session.jumpList[nextIndex];
    if (targetPos !== undefined) {
      session.lastJumpPos = cursor;
      dispatchCursor(view, targetPos);
    }
    return;
  }
  const nextIndex = Math.min(session.jumpList.length - 1, session.jumpIndex + count);
  if (nextIndex === session.jumpIndex) return;
  session.jumpIndex = nextIndex;
  const targetPos = session.jumpList[nextIndex];
  if (targetPos !== undefined) {
    session.lastJumpPos = cursor;
    dispatchCursor(view, targetPos);
  }
}

function resolveMark(ctx: VimContext, mark: string): number | null {
  const { session } = ctx;
  if (mark === "'" || mark === "`") return session.lastJumpPos;
  return session.marks.get(mark) ?? null;
}

function searchPosition(view: EditorView, request: SearchRequest): number | null {
  const target: EditorSearchTarget = view;
  const options = buildSearchOptions(request.pattern, request.wholeWord);
  const current = getSearchState(target);
  if (
    !current ||
    current.term !== request.pattern ||
    current.options.wholeWord !== options.wholeWord
  ) {
    setSearch(target, request.pattern, options);
  }
  const state = getSearchState(target);
  if (!state || state.matches.length === 0) return null;
  let index = -1;
  if (request.backward) {
    for (let at = state.matches.length - 1; at >= 0; at -= 1) {
      if (state.matches[at]!.from < request.from) {
        index = at;
        break;
      }
    }
    if (index === -1) index = state.matches.length - 1;
  } else {
    index = state.matches.findIndex((match) => match.from > request.from);
    if (index === -1) index = 0;
  }
  goToMatch(target, index);
  return state.matches[index]?.from ?? null;
}

function viewportTarget(
  ctx: VimContext,
  view: EditorView,
  which: "H" | "M" | "L",
  count: number,
): number | null {
  const { host } = ctx;
  if (typeof view.posAtCoords !== "function") return null;
  const container = host.scrollContainer(view) ?? (view.dom ? scrollParent(view.dom) : null);
  if (!container) return null;
  const rect = container.getBoundingClientRect();
  if (rect.height <= 0) return null;
  const domRect = view.dom.getBoundingClientRect();
  const x = Math.max(rect.left + 8, Math.min(domRect.left + 16, rect.right - 8));
  const lineHeight = 24;
  const offset = Math.max(0, count - 1) * lineHeight;
  const y =
    which === "H"
      ? Math.min(rect.bottom - 12, rect.top + 12 + offset)
      : which === "L"
        ? Math.max(rect.top + 12, rect.bottom - 12 - offset)
        : rect.top + rect.height / 2;
  const hit = view.posAtCoords({ left: x, top: y });
  return hit ? hit.pos : null;
}

export function scrollLines(
  ctx: VimContext,
  view: EditorView,
  direction: 1 | -1,
  count: number,
): void {
  const { host } = ctx;
  const container = host.scrollContainer(view) ?? (view.dom ? scrollParent(view.dom) : null);
  if (!container) return;
  const step = 28 * count * direction;
  container.scrollTo({ top: Math.max(0, container.scrollTop + step) });
  if (typeof view.coordsAtPos !== "function" || typeof view.posAtCoords !== "function") return;
  const vim = pluginState(view.state);
  const current = mode(ctx, view.state);
  const cursor = cursorOf(view.state, vim, current);
  const coords = view.coordsAtPos(cursor);
  const rect = container.getBoundingClientRect();
  if (coords.top < rect.top + 8 || coords.bottom > rect.bottom - 8) {
    const targetY = direction === 1 ? rect.top + 14 : rect.bottom - 14;
    const hit = view.posAtCoords({ left: Math.max(rect.left + 12, coords.left), top: targetY });
    if (hit) {
      if (current === "visual" || current === "visual-line") {
        enterVisual(ctx, view, vim.visualAnchor, hit.pos, current === "visual-line");
      } else {
        dispatchCursor(view, hit.pos);
      }
    }
  }
}

export function motionContext(
  ctx: VimContext,
  view: EditorView,
  cursor: number,
  count: number | null,
  operatorPending: boolean,
  changeOperator: boolean,
): MotionContext {
  const { host, session } = ctx;
  const container = host.scrollContainer(view);
  const pageLines = container ? Math.max(5, Math.floor(container.clientHeight / 28)) : 20;
  return {
    doc: view.state.doc,
    cursor,
    count,
    operatorPending,
    changeOperator,
    desiredColumn: session.desiredColumn,
    lastFind: shared.lastFind,
    pageLines,
    search: (request) => searchPosition(view, request),
    lastSearch: shared.lastSearch,
    resolveMark: (mark: string) => resolveMark(ctx, mark),
    viewportTarget: (which, n) => viewportTarget(ctx, view, which, n),
  };
}

export function rememberMotion(ctx: VimContext, target: MotionTarget): void {
  const { session } = ctx;
  if (target.lastFind) shared.lastFind = target.lastFind;
  if (target.lastSearch) shared.lastSearch = target.lastSearch;
  if (target.keepColumn) return;
  session.desiredColumn = target.desiredColumn;
  session.desiredX = null;
}

/** `j`/`k` over the rows the view wrapped; null hands over to logical line stepping. */
function displayRowTarget(
  ctx: VimContext,
  view: EditorView,
  cursor: number,
  motion: VimMotion,
  count: number | null,
): number | null {
  const { session } = ctx;
  if (motion.kind !== "simple") return null;
  const down = ROW_DOWN_KEYS.has(motion.key);
  if (!down && !ROW_UP_KEYS.has(motion.key)) return null;
  if (typeof view.coordsAtPos !== "function") return null;
  const goalX =
    session.desiredColumn === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : session.desiredX;
  const stepped = stepDisplayRow(
    view.state.doc,
    viewRowMeasure(view),
    cursor,
    down ? 1 : -1,
    count ?? 1,
    goalX,
  );
  if (!stepped) return null;
  session.desiredX = stepped.x;
  return stepped.pos;
}

/** `g0`, `g^`, and `g$` move to edges of the wrapped display row when layout is available. */
function displayRowEdgeTarget(
  ctx: VimContext,
  view: EditorView,
  cursor: number,
  motion: VimMotion,
): number | null {
  const { session } = ctx;
  if (motion.kind !== "simple") return null;
  if (motion.key !== "g0" && motion.key !== "g^" && motion.key !== "g$") return null;
  if (typeof view.coordsAtPos !== "function") return null;
  const bounds = displayRowBounds(view.state.doc, viewRowMeasure(view), cursor);
  if (!bounds) return null;
  if (motion.key === "g0") {
    session.desiredColumn = bounds.start;
    session.desiredX = null;
    return positionAt(bounds.line, bounds.start);
  }
  if (motion.key === "g$") {
    session.desiredColumn = Number.POSITIVE_INFINITY;
    session.desiredX = null;
    return positionAt(bounds.line, bounds.end);
  }
  const slice = bounds.line.text.slice(bounds.start, bounds.end + 1);
  const col = bounds.start + firstNonBlank(slice);
  session.desiredColumn = col;
  session.desiredX = null;
  return positionAt(bounds.line, Math.min(col, bounds.end));
}

function isJumpMotion(motion: VimMotion): boolean {
  if (motion.kind === "search" || motion.kind === "mark") return true;
  return motion.kind === "simple" && JUMP_MOTION_KEYS.has(motion.key);
}

export function moveToFirstNonBlank(view: EditorView, change: VimMeta): void {
  const line = lineAt(view.state.doc, view.state.selection.head);
  if (!line) return;
  dispatchCursor(view, positionAt(line, firstNonBlank(line.text)), change);
}

export function runMotion(
  ctx: VimContext,
  view: EditorView,
  motion: VimMotion,
  count: number | null,
): void {
  const { host } = ctx;
  const current = mode(ctx, view.state);
  const vim = pluginState(view.state);
  const inVisual = current === "visual" || current === "visual-line";
  const cursor = cursorOf(view.state, vim, current);
  if (motion.kind === "textobject") {
    if (!inVisual) return;
    const range = resolveTextObject(view.state.doc, cursor, motion, count);
    if (!range) return;
    const linewise = range.linewise || current === "visual-line";
    enterVisual(ctx, view, range.from, Math.max(range.from, range.to - 1), linewise);
    return;
  }
  if (motion.kind === "simple" && (motion.key === "G" || motion.key === "gg") && count !== null) {
    recordJump(ctx, cursor);
    host.jumpToLine(count);
    return;
  }
  if (!lineAt(view.state.doc, cursor)) {
    const $cursor = view.state.doc.resolve(cursor);
    const nearest = TextSelection.near(
      $cursor,
      motion.kind === "simple" && (motion.key === "k" || motion.key === "<Up>") ? -1 : 1,
    );
    if (nearest.head !== cursor) dispatchCursor(view, nearest.head);
    return;
  }
  const edgeTarget = displayRowEdgeTarget(ctx, view, cursor, motion);
  if (edgeTarget !== null) {
    if (inVisual) enterVisual(ctx, view, vim.visualAnchor, edgeTarget, current === "visual-line");
    else dispatchCursor(view, edgeTarget);
    return;
  }
  const rowTarget = displayRowTarget(ctx, view, cursor, motion, count);
  if (rowTarget !== null) {
    if (inVisual) enterVisual(ctx, view, vim.visualAnchor, rowTarget, current === "visual-line");
    else dispatchCursor(view, rowTarget);
    return;
  }
  const target = resolveMotion(motionContext(ctx, view, cursor, count, false, false), motion);
  if (!target) return;
  if (isJumpMotion(motion) && target.pos !== cursor) {
    recordJump(ctx, cursor);
  }
  rememberMotion(ctx, target);
  if (target.edge && target.pos === cursor) {
    if (motion.kind === "simple" && (motion.key === "G" || motion.key === "gg")) {
      if (host.documentEdge(target.edge)) moveToFirstNonBlank(view, {});
      return;
    }
    if (!inVisual) host.windowStep(target.edge === "end" ? 1 : -1);
    return;
  }
  if (
    motion.kind === "simple" &&
    (motion.key === "G" || motion.key === "gg") &&
    host.documentEdge(target.edge ?? "end")
  ) {
    moveToFirstNonBlank(view, {});
    return;
  }
  if (inVisual) {
    enterVisual(ctx, view, vim.visualAnchor, target.pos, current === "visual-line");
    return;
  }
  dispatchCursor(view, target.pos);
}

function buildSearchOptions(pattern: string, wholeWord: boolean) {
  const options = { caseSensitive: /\p{Lu}/u.test(pattern), wholeWord, regex: true };
  if (!buildRegex(pattern, options)) options.regex = false;
  return options;
}

export function scrollCursor(
  ctx: VimContext,
  view: EditorView,
  placement: "center" | "top" | "bottom",
): void {
  const { host } = ctx;
  if (typeof view.coordsAtPos !== "function" || typeof getComputedStyle !== "function") return;
  const container = host.scrollContainer(view) ?? scrollParent(view.dom);
  if (!container) return;
  const vim = pluginState(view.state);
  const cursor = cursorOf(view.state, vim, mode(ctx, view.state));
  const coords = view.coordsAtPos(cursor);
  const rect = container.getBoundingClientRect();
  const offset = coords.top - rect.top + container.scrollTop;
  const lineHeight = Math.max(16, coords.bottom - coords.top);
  const top =
    placement === "center"
      ? offset - container.clientHeight / 2 + lineHeight / 2
      : placement === "top"
        ? offset - 8
        : offset - container.clientHeight + lineHeight + 8;
  container.scrollTo({ top: Math.max(0, top) });
}
