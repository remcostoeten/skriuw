import { clearSearch } from "../search/plugin";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { applyOperator, currentLineRange, recordChange } from "./edits";
import {
  type VimLine,
  allLines,
  contiguousText,
  firstLine,
  lastLine,
  lineAt,
  positionAt,
} from "./lines";
import { recordJump } from "./navigation";
import { type VimContext, announce, dispatchCursor, meta, shared } from "./state";
import { firstNonBlank } from "./text";
import { t } from "@/shared/i18n/translate";

export function substitute(
  ctx: VimContext,
  view: EditorView,
  spec: string,
  scope: "line" | "all" | "visual",
): void {
  const { session } = ctx;
  const separator = spec.charAt(0);
  const parts: string[] = [];
  let current = "";
  for (let index = 1; index < spec.length; index += 1) {
    const character = spec[index]!;
    if (character === "\\" && spec[index + 1] === separator) {
      current += separator;
      index += 1;
      continue;
    }
    if (character === separator) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current);
  const [pattern = "", replacement = "", flags = ""] = parts;
  if (pattern.length === 0) return;
  let regex: RegExp;
  try {
    regex = new RegExp(
      pattern,
      `${flags.includes("g") ? "g" : ""}${flags.includes("i") ? "i" : ""}u`,
    );
  } catch {
    session.message = t("editor.invalidPattern", { pattern });
    return;
  }
  shared.lastSubstitute = spec;
  const { state } = view;
  let lines: VimLine[];
  if (scope === "all") lines = allLines(state.doc);
  else if (scope === "visual" && session.lastVisual) {
    const from = Math.min(session.lastVisual.anchor, session.lastVisual.head);
    const to = Math.max(session.lastVisual.anchor, session.lastVisual.head);
    lines = allLines(state.doc).filter((line) => line.end >= from && line.start <= to);
  } else {
    const line = lineAt(state.doc, state.selection.head);
    lines = line ? [line] : [];
  }
  const tr = state.tr;
  let replaced = 0;
  let lastPos: number | null = null;
  for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex -= 1) {
    const line = lines[lineIndex]!;
    const matches: RegExpExecArray[] = [];
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line.text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      matches.push(match);
      if (!regex.global) break;
    }
    for (let index = matches.length - 1; index >= 0; index -= 1) {
      const found = matches[index]!;
      const from = found.index;
      const to = from + found[0].length;
      if (!contiguousText(line, from, to)) continue;
      const single = new RegExp(regex.source, regex.flags.replace("g", ""));
      const text = found[0].replace(single, replacement);
      tr.insertText(text, positionAt(line, from), positionAt(line, to));
      replaced += 1;
      lastPos = positionAt(line, from);
    }
  }
  if (replaced === 0) {
    session.message = t("editor.patternNotFound", { pattern });
    return;
  }
  announce(ctx, t("editor.replacementsMade", { count: replaced }));
  recordChange(ctx, [`<ex:${scope === "all" ? "%" : ""}s${spec}>`]);
  const cursor = lastPos ?? state.selection.head;
  view.dispatch(
    meta(tr.setSelection(TextSelection.create(tr.doc, Math.min(cursor, tr.doc.content.size))), {
      mode: "normal",
    }).scrollIntoView(),
  );
}

export function runEx(ctx: VimContext, view: EditorView, text: string): void {
  const { host, session } = ctx;
  const command = text.trim();
  if (command.length === 0) return;
  if (/^\d+$/.test(command)) {
    recordJump(ctx, view.state.selection.head);
    host.jumpToLine(Number(command));
    return;
  }
  if (command === "$") {
    recordJump(ctx, view.state.selection.head);
    const last = lastLine(view.state.doc);
    if (last) dispatchCursor(view, positionAt(last, firstNonBlank(last.text)));
    return;
  }
  if (
    command === "w" ||
    command === "w!" ||
    command === "write" ||
    command === "write!" ||
    command === "ZZ"
  ) {
    host.write();
    return;
  }
  if (command === "q" || command === "quit" || command === "q!" || command === "quit!") {
    host.quit();
    return;
  }
  if (
    command === "wq" ||
    command === "wq!" ||
    command === "x" ||
    command === "x!" ||
    command === "xit" ||
    command === "xit!"
  ) {
    host.write();
    host.quit();
    return;
  }
  if (command === "noh" || command === "nohlsearch") {
    clearSearch(view);
    return;
  }
  if (command === "d" || command === "delete") {
    const range = currentLineRange(view, 1);
    if (range) applyOperator(ctx, view, "d", range, null, ["d", "d"], false);
    return;
  }
  if (command === "%d" || command === "%delete") {
    const first = firstLine(view.state.doc);
    const last = lastLine(view.state.doc);
    if (first && last) {
      applyOperator(
        ctx,
        view,
        "d",
        { from: first.start, to: last.end, linewise: true },
        null,
        ["<ex:%d>"],
        false,
      );
    }
    return;
  }
  if (command === "y" || command === "yank") {
    const range = currentLineRange(view, 1);
    if (range) applyOperator(ctx, view, "y", range, null, ["y", "y"], false);
    return;
  }
  if (command === "%y" || command === "%yank") {
    const first = firstLine(view.state.doc);
    const last = lastLine(view.state.doc);
    if (first && last) {
      applyOperator(
        ctx,
        view,
        "y",
        { from: first.start, to: last.end, linewise: true },
        null,
        ["<ex:%y>"],
        false,
      );
    }
    return;
  }
  const substitution = /^(%|'<,'>)?s(.+)$/su.exec(command);
  if (substitution) {
    const scope = substitution[1] === "%" ? "all" : substitution[1] ? "visual" : "line";
    substitute(ctx, view, substitution[2] ?? "", scope);
    return;
  }
  session.message = t("editor.notEditorCommand", { command });
}
