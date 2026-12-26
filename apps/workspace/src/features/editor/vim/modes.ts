import { type EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { runEditorKey } from "./dispatch";
import { contiguousText, hasCharacterAt, lineAt, lineOffset, positionAt } from "./lines";
import {
  type ReplayToken,
  type VimContext,
  dispatchCursor,
  forgetColumn,
  meta,
  mode,
  pluginState,
  shared,
} from "./state";
import { firstNonBlank, previousWordStart } from "./text";

function visualSelection(
  doc: EditorState["doc"],
  anchor: number,
  head: number,
  linewise: boolean,
): TextSelection {
  const size = doc.content.size;
  const clampedAnchor = Math.max(0, Math.min(anchor, size));
  const clampedHead = Math.max(0, Math.min(head, size));
  if (linewise) {
    const first = lineAt(doc, Math.min(clampedAnchor, clampedHead));
    const last = lineAt(doc, Math.max(clampedAnchor, clampedHead));
    if (first && last) {
      return clampedHead >= clampedAnchor
        ? TextSelection.create(doc, first.start, last.end)
        : TextSelection.create(doc, last.end, first.start);
    }
  }
  function pastChar(pos: number) {
    const line = lineAt(doc, pos);
    if (!line) return pos;
    const column = lineOffset(line, pos);
    return hasCharacterAt(line, column) ? positionAt(line, column + 1) : pos;
  }
  if (clampedHead >= clampedAnchor) {
    return TextSelection.create(doc, clampedAnchor, pastChar(clampedHead));
  }
  return TextSelection.create(doc, pastChar(clampedAnchor), clampedHead);
}

export function enterInsert(
  ctx: VimContext,
  view: EditorView,
  pos: number,
  keys: readonly string[],
): void {
  const { session } = ctx;
  session.insertOneShot = false;
  dispatchCursor(view, pos, { mode: "insert" });
  if (!session.replaying) {
    const tokens: ReplayToken[] = [];
    shared.lastChange = { keys: [...keys], insertTokens: tokens };
    session.insertCapture = tokens;
  }
}

export function exitInsert(ctx: VimContext, view: EditorView): void {
  const { session } = ctx;
  const head = view.state.selection.head;
  session.lastInsertPos = head;
  session.insertOneShot = false;
  const line = lineAt(view.state.doc, head);
  const column = line ? lineOffset(line, head) : 0;
  const pos = line && column > 0 ? positionAt(line, column - 1) : head;
  session.insertCapture = null;
  forgetColumn(ctx);
  dispatchCursor(view, pos, { mode: "normal" });
}

export function enterReplace(
  ctx: VimContext,
  view: EditorView,
  pos: number,
  keys: readonly string[],
): void {
  const { session } = ctx;
  session.replaceHistory = [];
  session.insertOneShot = false;
  dispatchCursor(view, pos, { mode: "replace" });
  if (!session.replaying) {
    const tokens: ReplayToken[] = [];
    shared.lastChange = { keys: [...keys], insertTokens: tokens };
    session.insertCapture = tokens;
  }
}

export function exitReplace(ctx: VimContext, view: EditorView): void {
  const { session } = ctx;
  const head = view.state.selection.head;
  session.replaceHistory = [];
  session.insertCapture = null;
  const line = lineAt(view.state.doc, head);
  const column = line ? lineOffset(line, head) : 0;
  const pos = line && column > 0 ? positionAt(line, column - 1) : head;
  forgetColumn(ctx);
  dispatchCursor(view, pos, { mode: "normal" });
}

export function handleReplaceText(ctx: VimContext, view: EditorView, text: string): void {
  const { session } = ctx;
  const { state } = view;
  const cursor = state.selection.head;
  const line = lineAt(state.doc, cursor);
  if (!line) {
    view.dispatch(state.tr.insertText(text, cursor, state.selection.to));
    return;
  }
  const column = lineOffset(line, cursor);
  const tr = state.tr;
  let pos = cursor;
  let col = column;
  for (const character of text) {
    if (col < line.text.length && contiguousText(line, col, col + 1)) {
      const previous = line.text[col] ?? null;
      session.replaceHistory.push({ pos, previous, length: character.length });
      tr.insertText(character, pos, pos + 1);
    } else {
      session.replaceHistory.push({ pos, previous: null, length: character.length });
      tr.insertText(character, pos, pos);
    }
    pos += character.length;
    col += 1;
  }
  view.dispatch(meta(tr.setSelection(TextSelection.create(tr.doc, pos)), { mode: "replace" }));
}

export function handleReplaceBackspace(ctx: VimContext, view: EditorView): void {
  const { session } = ctx;
  const entry = session.replaceHistory.pop();
  const { state } = view;
  const cursor = state.selection.head;
  if (entry && entry.pos >= 0 && entry.pos <= state.doc.content.size) {
    const tr = state.tr;
    const end = Math.min(entry.pos + entry.length, state.doc.content.size);
    if (entry.previous !== null) {
      tr.insertText(entry.previous, entry.pos, end);
    } else if (end > entry.pos) {
      tr.delete(entry.pos, end);
    }
    view.dispatch(
      meta(
        tr.setSelection(TextSelection.create(tr.doc, Math.min(entry.pos, tr.doc.content.size))),
        {
          mode: "replace",
        },
      ),
    );
    return;
  }
  const line = lineAt(state.doc, cursor);
  if (!line) return;
  const col = lineOffset(line, cursor);
  if (col > 0) dispatchCursor(view, positionAt(line, col - 1), { mode: "replace" });
}

export function handleInsertControlKey(ctx: VimContext, view: EditorView, key: string): boolean {
  const { session } = ctx;
  const { state } = view;
  if (key === "<C-c>") {
    if (!state.selection.empty) return false;
    if (session.macro && !session.replaying)
      session.macro.tokens.push({ kind: "key", key: "<Esc>" });
    exitInsert(ctx, view);
    return true;
  }
  if (key === "<C-h>") {
    const head = state.selection.head;
    const line = lineAt(state.doc, head);
    if (line && lineOffset(line, head) > 0) {
      const col = lineOffset(line, head);
      const from = positionAt(line, col - 1);
      view.dispatch(state.tr.delete(from, head).scrollIntoView());
      return true;
    }
    return runEditorKey(view, "<BS>");
  }
  if (key === "<C-w>") {
    const head = state.selection.head;
    const line = lineAt(state.doc, head);
    if (!line) return false;
    const col = lineOffset(line, head);
    if (col === 0) return runEditorKey(view, "<BS>");
    const start = previousWordStart(line.text, col) ?? 0;
    const from = positionAt(line, start);
    if (from < head) {
      view.dispatch(state.tr.delete(from, head).scrollIntoView());
      return true;
    }
    return false;
  }
  if (key === "<C-u>") {
    const head = state.selection.head;
    const line = lineAt(state.doc, head);
    if (!line) return false;
    const col = lineOffset(line, head);
    if (col === 0) return true;
    const nonBlank = firstNonBlank(line.text);
    const fromCol = col > nonBlank ? nonBlank : 0;
    const from = positionAt(line, fromCol);
    if (from < head) {
      view.dispatch(state.tr.delete(from, head).scrollIntoView());
    }
    return true;
  }
  if (key === "<C-o>") {
    session.insertOneShot = true;
    view.dispatch(meta(state.tr, { mode: "normal" }));
    return true;
  }
  return false;
}

export function enterVisual(
  ctx: VimContext,
  view: EditorView,
  anchor: number,
  head: number,
  linewise: boolean,
): void {
  const { session } = ctx;
  session.insertOneShot = false;
  const selection = visualSelection(view.state.doc, anchor, head, linewise);
  view.dispatch(
    meta(view.state.tr.setSelection(selection), {
      mode: linewise ? "visual-line" : "visual",
      visualAnchor: anchor,
      visualHead: head,
    }).scrollIntoView(),
  );
}

export function leaveVisual(ctx: VimContext, view: EditorView, cursor: number): void {
  const { session } = ctx;
  const vim = pluginState(view.state);
  session.lastVisual = {
    anchor: vim.visualAnchor,
    head: vim.visualHead,
    linewise: mode(ctx, view.state) === "visual-line",
  };
  dispatchCursor(view, cursor, { mode: "normal" });
}
