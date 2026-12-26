import { type EditorState, PluginKey, TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { LastFind } from "./motions";
import type { ClipboardBridge } from "./registers";

export type VimMode = "normal" | "insert" | "replace" | "visual" | "visual-line";

/**
 * What the editor host lends the plugin. Everything that touches the bounded
 * window, the save pipeline, or note identity stays with the host so the
 * plugin itself only ever sees an EditorState.
 */
export type VimHost = {
  enabled(): boolean;
  /** Identity of the open note; a change resets pending keys and prompts. */
  noteKey(): string | null;
  /** `u` / `ctrl-r`. Returning false falls back to ProseMirror history. */
  undo(view: EditorView): boolean;
  redo(view: EditorView): boolean;
  /** `:w`, `:wq`, `ZZ`. */
  write(): void;
  /** `:q`. */
  quit(): void;
  /** `:N`, `NG`, `Ngg`: one-based wrapped row of the rendered note; a bounded note counts Markdown lines. */
  jumpToLine(line: number): void;
  /** `gg` / `G` in a bounded note: returns true after moving the window and caret. */
  documentEdge(edge: "start" | "end"): boolean;
  /** `j` / `k` at the edge of a bounded window: returns true after shifting it. */
  windowStep(direction: 1 | -1): boolean;
  scrollContainer(view: EditorView): HTMLElement | null;
  clipboard: ClipboardBridge;
  onFeedback?(message: string): void;
};

export type VimPluginState = {
  mode: VimMode;
  visualAnchor: number;
  visualHead: number;
  /** False until the first Vim transaction, so a state built while Vim was off still opens in normal mode. */
  initialized: boolean;
};

export type VimMeta = Partial<Pick<VimPluginState, "mode" | "visualAnchor" | "visualHead">>;

export type ReplayToken = { kind: "key"; key: string } | { kind: "text"; text: string };

type Prompt = { prefix: ":" | "/" | "?"; text: string; pendingKeys: string[] };

type ReplaceEntry = { pos: number; previous: string | null; length: number };

export type VimSession = {
  keys: string[];
  prompt: Prompt | null;
  noteKey: string | null;
  macro: { register: string; tokens: ReplayToken[] } | null;
  insertCapture: ReplayToken[] | null;
  replaying: boolean;
  countOverride: number | null;
  message: string | null;
  desiredColumn: number | null;
  /** Screen x that display-row `j`/`k` return to; cleared with `desiredColumn`. */
  desiredX: number | null;
  lastVisual: { anchor: number; head: number; linewise: boolean } | null;
  marks: Map<string, number>;
  lastJumpPos: number | null;
  jumpList: number[];
  jumpIndex: number;
  lastInsertPos: number | null;
  insertOneShot: boolean;
  replaceHistory: ReplaceEntry[];
};

type LastChange = { keys: string[]; insertTokens: ReplayToken[] | null };

export type VimContext = {
  host: VimHost;
  session: VimSession;
};

export const vimPluginKey = new PluginKey<VimPluginState>("skriuw-vim");

export const shared = {
  lastFind: null as LastFind | null,
  lastSearch: null as { pattern: string; backward: boolean; wholeWord: boolean } | null,
  lastChange: null as LastChange | null,
  lastSubstitute: null as string | null,
  macros: new Map<string, ReplayToken[]>(),
  lastMacro: null as string | null,
};

export const INITIAL_STATE: VimPluginState = {
  mode: "normal",
  visualAnchor: 0,
  visualHead: 0,
  initialized: false,
};

export function pluginState(state: EditorState): VimPluginState {
  return vimPluginKey.getState(state) ?? INITIAL_STATE;
}

/** The mode the editor is effectively in: insert whenever Vim is off. */
export function vimModeOf(state: EditorState, enabled: boolean): VimMode {
  if (!enabled) return "insert";
  const current = pluginState(state);
  return current.initialized ? current.mode : "normal";
}

export function cursorOf(state: EditorState, vim: VimPluginState, mode: VimMode): number {
  return mode === "visual" || mode === "visual-line" ? vim.visualHead : state.selection.head;
}

export function meta(tr: Transaction, change: VimMeta = {}): Transaction {
  return tr.setMeta(vimPluginKey, change);
}

export function mode(ctx: VimContext, state: EditorState): VimMode {
  const { host } = ctx;
  return vimModeOf(state, host.enabled());
}

export function announce(ctx: VimContext, message: string): void {
  const { host, session } = ctx;
  session.message = message;
  host.onFeedback?.(message);
}

export function dispatchCursor(view: EditorView, pos: number, change: VimMeta = {}): void {
  const clamped = Math.max(0, Math.min(pos, view.state.doc.content.size));
  view.dispatch(
    meta(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, clamped)),
      change,
    ).scrollIntoView(),
  );
}

export function forgetColumn(ctx: VimContext): void {
  const { session } = ctx;
  session.desiredColumn = null;
  session.desiredX = null;
}
