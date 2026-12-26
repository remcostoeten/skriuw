import { productSchema } from "../schema";
import { chainCommands } from "prosemirror-commands";
import { liftListItem, sinkListItem } from "prosemirror-schema-list";
import { type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { runEditorKey } from "./dispatch";
import {
  countLinesInRange,
  firstLine,
  hasCharacterAt,
  lineAbove,
  lineAt,
  lineOffset,
  lineStep,
  positionAt,
} from "./lines";
import { enterInsert } from "./modes";
import { resolveMotion, resolveTextObject } from "./motions";
import { motionContext, moveToFirstNonBlank, rememberMotion } from "./navigation";
import {
  type CaseChange,
  type OperatorRange,
  changeCase,
  clearLinesForChange,
  deleteRange,
  putRegister,
  yankRange,
} from "./operators";
import type { VimCommand, VimOperator } from "./parser";
import { isClipboardRegister, readRegister, textRegister } from "./registers";
import {
  type VimContext,
  type VimMode,
  announce,
  dispatchCursor,
  meta,
  mode,
  pluginState,
  shared,
  vimPluginKey,
} from "./state";

export function pluralized(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

function rangeUnitCount(
  state: EditorState,
  range: OperatorRange,
): { count: number; unit: "line" | "character" } {
  if (range.linewise) {
    return { count: countLinesInRange(state.doc, range.from, range.to), unit: "line" };
  }
  const text = state.doc.textBetween(range.from, range.to, "\n", "\uFFFC");
  return { count: Math.max(1, Array.from(text).length), unit: "character" };
}

export function operatorFeedback(
  state: EditorState,
  range: OperatorRange,
  action: "yanked" | "deleted" | "changed" | "indented" | "outdented",
): string {
  const { count, unit } = rangeUnitCount(state, range);
  return `${pluralized(count, unit)} ${action}`;
}

export function recordChange(ctx: VimContext, keys: readonly string[]): void {
  const { session } = ctx;
  if (session.replaying) return;
  shared.lastChange = { keys: [...keys], insertTokens: null };
}

export function operatorRange(
  ctx: VimContext,
  view: EditorView,
  command: Extract<VimCommand, { type: "operator" }>,
  count: number | null,
): OperatorRange | null {
  const cursor = view.state.selection.head;
  if (command.motion === null) {
    const line = lineAt(view.state.doc, cursor);
    if (!line) return null;
    const stepped = lineStep(view.state.doc, line, 1, (count ?? 1) - 1);
    return { from: line.start, to: stepped.line.end, linewise: true };
  }
  if (command.motion.kind === "textobject") {
    return resolveTextObject(view.state.doc, cursor, command.motion, count);
  }
  if (
    command.motion.kind === "simple" &&
    (command.motion.key === "G" || command.motion.key === "gg") &&
    count !== null
  ) {
    const first = firstLine(view.state.doc);
    if (!first) return null;
    const dest = lineStep(view.state.doc, first, 1, Math.max(0, count - 1)).line;
    return {
      from: Math.min(cursor, dest.start),
      to: Math.max(cursor, dest.end),
      linewise: true,
    };
  }
  const target = resolveMotion(
    motionContext(ctx, view, cursor, count, true, command.operator === "c"),
    command.motion,
  );
  if (!target || (target.edge && target.pos === cursor)) return null;
  rememberMotion(ctx, target);
  if (target.linewise) {
    return {
      from: Math.min(cursor, target.pos),
      to: Math.max(cursor, target.pos),
      linewise: true,
    };
  }
  const from = Math.min(cursor, target.pos);
  let to = Math.max(cursor, target.pos);
  if (target.inclusive) {
    const line = lineAt(view.state.doc, to);
    if (line && hasCharacterAt(line, lineOffset(line, to)))
      to = positionAt(line, lineOffset(line, to) + 1);
  }
  if (from === to) return null;
  return { from, to, linewise: false };
}

export function applyOperator(
  ctx: VimContext,
  view: EditorView,
  operator: VimOperator,
  range: OperatorRange,
  register: string | null,
  keys: readonly string[],
  fromVisual: boolean,
): void {
  const { host, session } = ctx;
  const { state } = view;
  const clipboard = host.clipboard;
  function finish(tr: Transaction, cursor: number, nextMode: VimMode = "normal") {
    view.dispatch(
      meta(
        tr.setSelection(
          TextSelection.create(tr.doc, Math.max(0, Math.min(cursor, tr.doc.content.size))),
        ),
        { mode: nextMode },
      ).scrollIntoView(),
    );
  }
  if (fromVisual) {
    const vim = pluginState(state);
    session.lastVisual = {
      anchor: vim.visualAnchor,
      head: vim.visualHead,
      linewise: range.linewise,
    };
  }
  switch (operator) {
    case "y": {
      yankRange(state.doc, range, register, { yank: true, clipboard });
      announce(ctx, operatorFeedback(state, range, "yanked"));
      finish(state.tr, range.linewise && !fromVisual ? state.selection.head : range.from);
      return;
    }
    case "d": {
      yankRange(state.doc, range, register, { yank: false, clipboard });
      announce(ctx, operatorFeedback(state, range, "deleted"));
      const tr = state.tr;
      const cursor = deleteRange(tr, range);
      recordChange(ctx, keys);
      finish(tr, cursor);
      return;
    }
    case "c": {
      yankRange(state.doc, range, register, { yank: false, clipboard });
      announce(ctx, operatorFeedback(state, range, "changed"));
      const tr = state.tr;
      const cursor = range.linewise
        ? clearLinesForChange(tr, range)
        : (tr.delete(range.from, range.to), range.from);
      view.dispatch(meta(tr, { mode: "insert" }));
      enterInsert(ctx, view, cursor, keys);
      return;
    }
    case ">":
    case "<": {
      const listItem = productSchema.nodes.list_item;
      const checkItem = productSchema.nodes.check_item;
      const toggleItem = productSchema.nodes.toggle_item;
      if (!listItem || !checkItem || !toggleItem) return;
      const command =
        operator === ">"
          ? chainCommands(sinkListItem(checkItem), sinkListItem(toggleItem), sinkListItem(listItem))
          : chainCommands(
              liftListItem(checkItem),
              liftListItem(toggleItem),
              liftListItem(listItem),
            );
      const selected = state.apply(
        state.tr.setSelection(TextSelection.create(state.doc, range.from, range.to)),
      );
      let result: Transaction | null = null;
      const ran = command(selected, (tr) => {
        result = tr;
      });
      recordChange(ctx, keys);
      if (!ran || !result) {
        finish(state.tr, range.from);
        return;
      }
      announce(ctx, operatorFeedback(state, range, operator === ">" ? "indented" : "outdented"));
      const applied: Transaction = result;
      const mapped = applied.mapping.map(range.from);
      view.dispatch(meta(applied, { mode: "normal" }));
      moveToFirstNonBlank(view, {});
      if (mapped < 0) return;
      return;
    }
    case "g~":
    case "gu":
    case "gU": {
      const change: CaseChange =
        operator === "g~" ? "toggle" : operator === "gu" ? "lower" : "upper";
      const tr = state.tr;
      const cursor = changeCase(tr, range, change);
      recordChange(ctx, keys);
      announce(ctx, operatorFeedback(state, range, "changed"));
      finish(tr, cursor);
      return;
    }
    default:
      return;
  }
}

export function visualRange(ctx: VimContext, view: EditorView): OperatorRange {
  const vim = pluginState(view.state);
  const linewise = mode(ctx, view.state) === "visual-line";
  const from = Math.min(vim.visualAnchor, vim.visualHead);
  const head = Math.max(vim.visualAnchor, vim.visualHead);
  if (linewise) return { from, to: head, linewise: true };
  const line = lineAt(view.state.doc, head);
  const to =
    line && hasCharacterAt(line, lineOffset(line, head))
      ? positionAt(line, lineOffset(line, head) + 1)
      : head;
  return { from, to, linewise: false };
}

export function currentLineRange(view: EditorView, count: number | null): OperatorRange | null {
  const line = lineAt(view.state.doc, view.state.selection.head);
  if (!line) return null;
  const stepped = lineStep(view.state.doc, line, 1, (count ?? 1) - 1);
  return { from: line.start, to: stepped.line.end, linewise: true };
}

export function put(
  ctx: VimContext,
  view: EditorView,
  register: string | null,
  after: boolean,
  count: number,
  keys: readonly string[],
  cursorAfter: boolean,
): void {
  const { host } = ctx;
  function apply(content: ReturnType<typeof readRegister>) {
    if (!content) return;
    const tr = view.state.tr;
    const cursor = putRegister(tr, view.state.selection.head, content, after, count);
    recordChange(ctx, keys);
    const unit = content.linewise ? "line" : "character";
    const contentCount = content.linewise
      ? Math.max(1, content.blocks?.length ?? (content.text.match(/\n/gu)?.length || 1))
      : Math.max(1, Array.from(content.text).length);
    announce(ctx, `${pluralized(contentCount * count, unit)} put`);
    const finalCursor = cursorAfter ? Math.min(cursor + 1, tr.doc.content.size) : cursor;
    view.dispatch(
      meta(tr.setSelection(TextSelection.create(tr.doc, finalCursor)), {
        mode: "normal",
      }).scrollIntoView(),
    );
  }
  if (isClipboardRegister(register)) {
    void host.clipboard.read().then((text) => {
      if (text.length > 0) apply(textRegister(text, text.includes("\n") && text.endsWith("\n")));
    });
    return;
  }
  apply(readRegister(register));
}

export function insertTypedText(view: EditorView, text: string): void {
  const { from, to } = view.state.selection;
  const plugins = view.state.plugins;
  const start = plugins.findIndex((candidate) => candidate.spec.key === vimPluginKey) + 1;
  function fallback() {
    return view.state.tr.insertText(text, from, to);
  }
  for (let index = start; index < plugins.length; index += 1) {
    const candidate = plugins[index];
    const handler = candidate?.props.handleTextInput;
    if (candidate && handler && handler.call(candidate, view, from, to, text, fallback)) return;
  }
  view.dispatch(fallback());
}

export function openLineBelow(ctx: VimContext, view: EditorView, keys: readonly string[]): void {
  const line = lineAt(view.state.doc, view.state.selection.head);
  if (!line) return;
  dispatchCursor(view, line.end, { mode: "insert" });
  runEditorKey(view, "<CR>");
  enterInsert(ctx, view, view.state.selection.head, keys);
}

export function openLineAbove(ctx: VimContext, view: EditorView, keys: readonly string[]): void {
  const line = lineAt(view.state.doc, view.state.selection.head);
  if (!line) return;
  dispatchCursor(view, line.start, { mode: "insert" });
  runEditorKey(view, "<CR>");
  const after = lineAt(view.state.doc, view.state.selection.head);
  const above = after ? lineAbove(view.state.doc, after) : null;
  enterInsert(ctx, view, above ? above.end : view.state.selection.head, keys);
}
