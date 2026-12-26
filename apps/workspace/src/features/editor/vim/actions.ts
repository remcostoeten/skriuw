import { redo, undo } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { runEditorKey } from "./dispatch";
import {
  applyOperator,
  currentLineRange,
  insertTypedText,
  openLineAbove,
  openLineBelow,
  operatorFeedback,
  operatorRange,
  put,
  recordChange,
  visualRange,
} from "./edits";
import { runEx, substitute } from "./ex";
import { keyToCharacter } from "./keys";
import {
  type VimLine,
  contiguousText,
  hasCharacterAt,
  lastCursorIndex,
  lineAt,
  lineOffset,
  lineStep,
  positionAt,
} from "./lines";
import {
  enterInsert,
  enterReplace,
  enterVisual,
  exitInsert,
  exitReplace,
  handleReplaceBackspace,
  handleReplaceText,
  leaveVisual,
} from "./modes";
import { jumpListStep, runMotion, scrollCursor, scrollLines } from "./navigation";
import {
  type CaseChange,
  type OperatorRange,
  adjustNumber,
  changeCase,
  deleteRange,
  joinLines,
  putRegister,
  replaceCharacters,
  yankRange,
} from "./operators";
import { type VimCommand, parseVimKeys } from "./parser";
import { isClipboardRegister, readRegister } from "./registers";
import {
  type ReplayToken,
  type VimContext,
  announce,
  dispatchCursor,
  meta,
  mode,
  pluginState,
  shared,
} from "./state";
import { firstNonBlank, numberAtOrAfter } from "./text";
import { countFeedback } from "./feedback";
import { t } from "@/shared/i18n/translate";

function replayTokens(ctx: VimContext, view: EditorView, tokens: readonly ReplayToken[]): void {
  for (const token of tokens) {
    const current = mode(ctx, view.state);
    if (token.kind === "text") {
      if (current === "insert") insertTypedText(view, token.text);
      else if (current === "replace") handleReplaceText(ctx, view, token.text);
      continue;
    }
    if (current === "insert") {
      if (token.key === "<Esc>") exitInsert(ctx, view);
      else runEditorKey(view, token.key);
      continue;
    }
    if (current === "replace") {
      if (token.key === "<Esc>") exitReplace(ctx, view);
      else if (token.key === "<BS>") handleReplaceBackspace(ctx, view);
      else runEditorKey(view, token.key);
      continue;
    }
    feedKey(ctx, view, token.key);
  }
}

function repeatLastChange(ctx: VimContext, view: EditorView, count: number | null): void {
  const { session } = ctx;
  const change = shared.lastChange;
  if (!change || session.replaying) return;
  session.replaying = true;
  session.countOverride = count;
  try {
    const saved = session.keys;
    session.keys = [];
    for (const key of change.keys) feedKey(ctx, view, key);
    session.countOverride = null;
    if (change.insertTokens) {
      replayTokens(ctx, view, change.insertTokens);
      const afterMode = mode(ctx, view.state);
      if (afterMode === "insert") exitInsert(ctx, view);
      else if (afterMode === "replace") exitReplace(ctx, view);
    }
    session.keys = saved;
  } finally {
    session.replaying = false;
    session.countOverride = null;
  }
}

function playMacro(ctx: VimContext, view: EditorView, name: string, count: number | null): void {
  const { session } = ctx;
  const register = name === "@" ? shared.lastMacro : name;
  if (!register) return;
  const tokens = shared.macros.get(register.toLowerCase());
  if (!tokens || session.replaying) return;
  shared.lastMacro = register;
  session.replaying = true;
  try {
    for (let remaining = count ?? 1; remaining > 0; remaining -= 1) {
      const saved = session.keys;
      session.keys = [];
      replayTokens(ctx, view, tokens);
      session.keys = saved;
    }
  } finally {
    session.replaying = false;
  }
}

function runNormalAction(
  ctx: VimContext,
  view: EditorView,
  command: Extract<VimCommand, { type: "action" }>,
  count: number | null,
  keys: readonly string[],
): void {
  const { host, session } = ctx;
  const { state } = view;
  const cursor = state.selection.head;
  const line = lineAt(state.doc, cursor);
  const column = line ? lineOffset(line, cursor) : 0;
  const n = count ?? 1;
  switch (command.action) {
    case "i":
      enterInsert(ctx, view, cursor, keys);
      return;
    case "a":
      enterInsert(
        ctx,
        view,
        line && hasCharacterAt(line, column) ? positionAt(line, column + 1) : cursor,
        keys,
      );
      return;
    case "I":
      enterInsert(ctx, view, line ? positionAt(line, firstNonBlank(line.text)) : cursor, keys);
      return;
    case "A":
      enterInsert(ctx, view, line ? line.end : cursor, keys);
      return;
    case "o":
      openLineBelow(ctx, view, keys);
      return;
    case "O":
      openLineAbove(ctx, view, keys);
      return;
    case "R":
      enterReplace(ctx, view, cursor, keys);
      return;
    case "gi": {
      const targetPos =
        session.lastInsertPos !== null
          ? Math.max(0, Math.min(session.lastInsertPos, state.doc.content.size))
          : cursor;
      enterInsert(ctx, view, targetPos, keys);
      return;
    }
    case "x":
    case "<Del>":
    case "X":
    case "s": {
      if (!line) return;
      const backward = command.action === "X";
      const from = backward ? positionAt(line, Math.max(0, column - n)) : cursor;
      const to = backward ? cursor : positionAt(line, Math.min(line.text.length, column + n));
      if (from === to) return;
      applyOperator(
        ctx,
        view,
        command.action === "s" ? "c" : "d",
        { from, to, linewise: false },
        command.register,
        keys,
        false,
      );
      return;
    }
    case "S": {
      const range = currentLineRange(view, count);
      if (range) applyOperator(ctx, view, "c", range, command.register, keys, false);
      return;
    }
    case "D":
    case "C": {
      if (!line) return;
      const stepped = lineStep(state.doc, line, 1, n - 1).line;
      const range = { from: cursor, to: stepped.end, linewise: false };
      applyOperator(
        ctx,
        view,
        command.action === "D" ? "d" : "c",
        range,
        command.register,
        keys,
        false,
      );
      return;
    }
    case "Y": {
      const range = currentLineRange(view, count);
      if (range) applyOperator(ctx, view, "y", range, command.register, keys, false);
      return;
    }
    case "p":
    case "P":
    case "gp":
    case "gP":
      put(
        ctx,
        view,
        command.register,
        command.action.endsWith("p"),
        n,
        keys,
        command.action.startsWith("g"),
      );
      return;
    case "J":
    case "gJ": {
      const tr = state.tr;
      const joinPoint = joinLines(tr, cursor, n, command.action === "J");
      recordChange(ctx, keys);
      announce(ctx, countFeedback(n, "line", "joined"));
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, joinPoint)), {
          mode: "normal",
        }).scrollIntoView(),
      );
      return;
    }
    case "u":
      if (!host.undo(view)) undo(state, (tr) => view.dispatch(meta(tr, { mode: "normal" })));
      return;
    case "<C-r>":
      if (!host.redo(view)) redo(state, (tr) => view.dispatch(meta(tr, { mode: "normal" })));
      return;
    case "<C-e>":
      scrollLines(ctx, view, 1, n);
      return;
    case "<C-y>":
      scrollLines(ctx, view, -1, n);
      return;
    case "<C-o>":
      jumpListStep(ctx, view, -1, n);
      return;
    case "<C-i>":
      jumpListStep(ctx, view, 1, n);
      return;
    case "setMark":
      if (command.character) {
        session.marks.set(command.character, cursor);
      }
      return;
    case "replace": {
      if (!line || !command.character || column + n > line.text.length) return;
      if (command.character === "\n") {
        const tr = state.tr.delete(cursor, positionAt(line, column + n));
        view.dispatch(meta(tr, { mode: "insert" }));
        runEditorKey(view, "<CR>");
        recordChange(ctx, keys);
        dispatchCursor(view, view.state.selection.head, { mode: "normal" });
        return;
      }
      if (!contiguousText(line, column, column + n)) return;
      const tr = state.tr;
      const end = replaceCharacters(
        tr,
        { from: cursor, to: positionAt(line, column + n), linewise: false },
        command.character,
      );
      recordChange(ctx, keys);
      announce(ctx, countFeedback(n, "character", "replaced"));
      view.dispatch(meta(tr.setSelection(TextSelection.create(tr.doc, end)), { mode: "normal" }));
      return;
    }
    case "~": {
      if (!line || !hasCharacterAt(line, column)) return;
      const to = positionAt(line, Math.min(line.text.length, column + n));
      const tr = state.tr;
      changeCase(tr, { from: cursor, to, linewise: false }, "toggle");
      recordChange(ctx, keys);
      announce(
        ctx,
        countFeedback(Math.max(1, lineOffset(line, to) - column), "character", "changed"),
      );
      const next = Math.min(lineOffset(line, to), lastCursorIndex(line));
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, positionAt(line, next))), {
          mode: "normal",
        }),
      );
      return;
    }
    case ".":
      repeatLastChange(ctx, view, count);
      return;
    case "v":
      enterVisual(ctx, view, cursor, cursor, false);
      return;
    case "V":
      enterVisual(ctx, view, cursor, cursor, true);
      return;
    case "gv":
      if (session.lastVisual) {
        const last = session.lastVisual;
        enterVisual(ctx, view, last.anchor, last.head, last.linewise);
      }
      return;
    case "<C-a>":
    case "<C-x>": {
      if (!line) return;
      const number = numberAtOrAfter(line.text, column);
      if (!number || !contiguousText(line, number.from, number.to)) return;
      const tr = state.tr;
      const end = adjustNumber(tr, line, number, command.action === "<C-a>" ? n : -n);
      recordChange(ctx, keys);
      announce(
        ctx,
        t(command.action === "<C-a>" ? "editor.numberIncreased" : "editor.numberDecreased", {
          count: n,
        }),
      );
      view.dispatch(meta(tr.setSelection(TextSelection.create(tr.doc, end)), { mode: "normal" }));
      return;
    }
    case "zz":
    case "z.":
      scrollCursor(ctx, view, "center");
      return;
    case "zt":
    case "z<CR>":
      scrollCursor(ctx, view, "top");
      return;
    case "zb":
    case "z-":
      scrollCursor(ctx, view, "bottom");
      return;
    case "ZZ":
      host.write();
      return;
    case "ZQ":
      host.quit();
      return;
    case "startRecording":
      if (command.character) {
        session.macro = { register: command.character, tokens: [] };
      }
      return;
    case "stopRecording":
      if (session.macro) {
        const tokens = session.macro.tokens.slice(0, -1);
        shared.macros.set(session.macro.register.toLowerCase(), tokens);
        shared.lastMacro = session.macro.register;
        session.macro = null;
      }
      return;
    case "playMacro":
      if (command.character) playMacro(ctx, view, command.character, count);
      return;
    case "&":
      if (shared.lastSubstitute) substitute(ctx, view, shared.lastSubstitute, "line");
      return;
    case "<Esc>":
    case "<C-c>":
    default:
      return;
  }
}

function runVisualAction(
  ctx: VimContext,
  view: EditorView,
  command: Extract<VimCommand, { type: "action" }>,
  count: number | null,
  keys: readonly string[],
): void {
  const { host, session } = ctx;
  const { state } = view;
  const vim = pluginState(state);
  const linewise = mode(ctx, state) === "visual-line";
  const range = visualRange(ctx, view);
  function lineRange(): OperatorRange {
    return { from: range.from, to: range.to, linewise: true };
  }
  switch (command.action) {
    case "<Esc>":
    case "<C-c>":
    case "v":
      if (command.action === "v" && !linewise) leaveVisual(ctx, view, vim.visualHead);
      else if (command.action === "v")
        enterVisual(ctx, view, vim.visualAnchor, vim.visualHead, false);
      else leaveVisual(ctx, view, vim.visualHead);
      return;
    case "V":
      if (linewise) leaveVisual(ctx, view, vim.visualHead);
      else enterVisual(ctx, view, vim.visualAnchor, vim.visualHead, true);
      return;
    case "o":
    case "O":
      enterVisual(ctx, view, vim.visualHead, vim.visualAnchor, linewise);
      return;
    case "d":
    case "x":
    case "<Del>":
      applyOperator(ctx, view, "d", range, command.register, keys, true);
      return;
    case "D":
    case "X":
      applyOperator(ctx, view, "d", lineRange(), command.register, keys, true);
      return;
    case "c":
    case "s":
      applyOperator(ctx, view, "c", range, command.register, keys, true);
      return;
    case "C":
    case "S":
    case "R":
      applyOperator(ctx, view, "c", lineRange(), command.register, keys, true);
      return;
    case "y":
      applyOperator(ctx, view, "y", range, command.register, keys, true);
      return;
    case "Y":
      applyOperator(ctx, view, "y", lineRange(), command.register, keys, true);
      return;
    case ">":
    case "<":
      applyOperator(ctx, view, command.action, lineRange(), command.register, keys, true);
      return;
    case "~":
    case "u":
    case "U":
    case "g~":
    case "gu":
    case "gU": {
      const change: CaseChange =
        command.action === "u" || command.action === "gu"
          ? "lower"
          : command.action === "U" || command.action === "gU"
            ? "upper"
            : "toggle";
      const tr = state.tr;
      const cursor = changeCase(tr, range, change);
      recordChange(ctx, keys);
      announce(ctx, operatorFeedback(state, range, "changed"));
      session.lastVisual = { anchor: vim.visualAnchor, head: vim.visualHead, linewise };
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, cursor)), { mode: "normal" }),
      );
      return;
    }
    case "J":
    case "gJ": {
      const first = lineAt(state.doc, range.from);
      const last = lineAt(
        state.doc,
        range.linewise ? range.to : Math.max(range.from, range.to - 1),
      );
      if (!first || !last) return;
      let lines = 1;
      let current: VimLine | null = first;
      while (
        current &&
        !(current.blockPos === last.blockPos && current.segmentIndex === last.segmentIndex)
      ) {
        current = lineStep(state.doc, current, 1, 1).line;
        lines += 1;
        if (lines > 10_000) break;
      }
      const tr = state.tr;
      const joinPoint = joinLines(tr, first.start, Math.max(2, lines), command.action === "J");
      recordChange(ctx, keys);
      announce(ctx, countFeedback(lines, "line", "joined"));
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, joinPoint)), { mode: "normal" }),
      );
      return;
    }
    case "p":
    case "P": {
      const content = isClipboardRegister(command.register) ? null : readRegister(command.register);
      if (!content) return;
      yankRange(state.doc, range, null, { yank: false, clipboard: host.clipboard });
      const tr = state.tr;
      const cursor = deleteRange(tr, range);
      const putAt = Math.max(0, Math.min(cursor, tr.doc.content.size));
      const afterPut = putRegister(
        tr.setSelection(TextSelection.create(tr.doc, putAt)),
        putAt,
        content,
        false,
        count ?? 1,
      );
      recordChange(ctx, keys);
      announce(ctx, operatorFeedback(state, range, "changed"));
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, afterPut)), {
          mode: "normal",
        }).scrollIntoView(),
      );
      return;
    }
    case "replace": {
      if (!command.character) return;
      const tr = state.tr;
      replaceCharacters(tr, range, command.character);
      recordChange(ctx, keys);
      announce(ctx, operatorFeedback(state, range, "changed"));
      view.dispatch(
        meta(tr.setSelection(TextSelection.create(tr.doc, range.from)), { mode: "normal" }),
      );
      return;
    }
    case "I":
      enterInsert(ctx, view, range.from, keys);
      return;
    case "A":
      enterInsert(ctx, view, range.to, keys);
      return;
    case "gv":
      return;
    case "<C-e>":
      scrollLines(ctx, view, 1, count ?? 1);
      return;
    case "<C-y>":
      scrollLines(ctx, view, -1, count ?? 1);
      return;
    case "zz":
      scrollCursor(ctx, view, "center");
      return;
    case "zt":
      scrollCursor(ctx, view, "top");
      return;
    case "zb":
      scrollCursor(ctx, view, "bottom");
      return;
    default:
      return;
  }
}

function runCommand(
  ctx: VimContext,
  view: EditorView,
  command: VimCommand,
  keys: readonly string[],
): void {
  const { session } = ctx;
  const current = mode(ctx, view.state);
  const count = session.countOverride ?? command.count;
  const wasOneShot = session.insertOneShot;
  session.insertOneShot = false;
  if (command.type === "motion") {
    runMotion(ctx, view, command.motion, count);
  } else if (command.type === "operator") {
    const range = operatorRange(ctx, view, command, count);
    if (range) applyOperator(ctx, view, command.operator, range, command.register, keys, false);
  } else if (current === "visual" || current === "visual-line") {
    runVisualAction(ctx, view, command, count, keys);
  } else {
    runNormalAction(ctx, view, command, count, keys);
  }
  if (wasOneShot && mode(ctx, view.state) === "normal") {
    dispatchCursor(view, view.state.selection.head, { mode: "insert" });
  }
}

export function handlePromptKey(ctx: VimContext, view: EditorView, key: string): void {
  const { session } = ctx;
  const prompt = session.prompt;
  if (!prompt) return;
  if (key === "<Esc>" || key === "<C-c>") {
    session.prompt = null;
    return;
  }
  if (key === "<BS>") {
    if (prompt.text.length === 0) session.prompt = null;
    else prompt.text = prompt.text.slice(0, -1);
    return;
  }
  if (key === "<C-u>") {
    prompt.text = "";
    return;
  }
  if (key === "<C-w>") {
    prompt.text = prompt.text.replace(/\S+\s*$/u, "");
    return;
  }
  if (key === "<CR>") {
    session.prompt = null;
    if (prompt.prefix === ":") {
      runEx(ctx, view, prompt.text);
      return;
    }
    const pattern = prompt.text.length > 0 ? prompt.text : (shared.lastSearch?.pattern ?? "");
    if (pattern.length === 0) return;
    const keys = [...prompt.pendingKeys, `<search:${prompt.prefix}${pattern}>`];
    feedKeys(ctx, view, keys);
    return;
  }
  const character = keyToCharacter(key);
  if (character !== null && character !== "\n") prompt.text += character;
}

function feedKeys(ctx: VimContext, view: EditorView, keys: readonly string[]): void {
  const { session } = ctx;
  const saved = session.keys;
  session.keys = [];
  for (const key of keys) feedKey(ctx, view, key);
  session.keys = saved.length > 0 && session.keys.length === 0 ? [] : session.keys;
}

export function feedKey(ctx: VimContext, view: EditorView, key: string): void {
  const { session } = ctx;
  const current = mode(ctx, view.state);
  if (session.macro && !session.replaying) session.macro.tokens.push({ kind: "key", key });
  if (key.startsWith("<ex:")) {
    runEx(ctx, view, key.slice(4, -1));
    return;
  }
  session.keys.push(key);
  session.message = null;
  const result = parseVimKeys(session.keys, {
    mode: current === "normal" ? "normal" : "visual",
    recording: session.macro !== null,
  });
  if (result.status === "pending") return;
  const keys = session.keys;
  session.keys = [];
  if (result.status === "invalid") {
    if (session.insertOneShot && current === "normal") {
      session.insertOneShot = false;
      dispatchCursor(view, view.state.selection.head, { mode: "insert" });
    }
    return;
  }
  if (result.status === "prompt") {
    const pendingKeys = keys.slice(0, -1);
    let text = "";
    if (result.prefix === ":" && (current === "visual" || current === "visual-line")) {
      text = "'<,'>";
      leaveVisual(ctx, view, pluginState(view.state).visualHead);
    }
    session.prompt = { prefix: result.prefix, text, pendingKeys };
    return;
  }
  runCommand(ctx, view, result.command, keys);
}
