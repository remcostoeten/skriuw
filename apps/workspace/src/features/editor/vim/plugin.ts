import { type EditorState, Plugin, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { feedKey, handlePromptKey } from "./actions";
import { vimKeyFromEvent } from "./keys";
import { hasCharacterAt, lineAt, lineOffset, positionAt } from "./lines";
import {
  exitInsert,
  exitReplace,
  handleInsertControlKey,
  handleReplaceBackspace,
  handleReplaceText,
} from "./modes";
import { describePendingKeys } from "./parser";
import { readRegister, writeRegister } from "./registers";
import {
  type VimContext,
  type VimHost,
  type VimMeta,
  type VimMode,
  type VimPluginState,
  type VimSession,
  cursorOf,
  forgetColumn,
  meta,
  mode,
  pluginState,
  shared,
  vimModeOf,
  vimPluginKey,
  INITIAL_STATE,
} from "./state";
import { t } from "@/shared/i18n/translate";

export { vimModeOf, vimPluginKey } from "./state";
export type { VimHost, VimMode } from "./state";

const VIM_CONTROL_KEYS = new Set([
  "<C-r>",
  "<C-d>",
  "<C-u>",
  "<C-f>",
  "<C-b>",
  "<C-e>",
  "<C-y>",
  "<C-o>",
  "<C-i>",
  "<C-a>",
  "<C-x>",
  "<C-c>",
  "<Esc>",
]);

const INSERT_RECORDED_KEYS = new Set([
  "<CR>",
  "<BS>",
  "<Tab>",
  "<Del>",
  "<Left>",
  "<Right>",
  "<Up>",
  "<Down>",
]);

export function isVimVisual(state: EditorState, enabled: boolean): boolean {
  const mode = vimModeOf(state, enabled);
  return mode === "visual" || mode === "visual-line";
}

/** Re-applies a previous state's mode to a rebuilt state, e.g. after a bounded window move. */
export function carryVimState(previous: EditorState, next: EditorState): EditorState {
  const before = vimPluginKey.getState(previous);
  if (!before || !before.initialized) return next;
  return next.apply(
    next.tr.setMeta(vimPluginKey, {
      mode: before.mode === "insert" ? "insert" : "normal",
    } satisfies VimMeta),
  );
}

/** Flips the mode when the setting changes so the active note repaints immediately. */
export function setVimEnabled(view: EditorView, enabled: boolean): void {
  const meta: VimMeta = { mode: enabled ? "normal" : "insert" };
  view.dispatch(view.state.tr.setMeta(vimPluginKey, meta).setMeta("addToHistory", false));
}

function modeLabel(mode: VimMode): string {
  return mode === "visual-line" ? "visual line" : mode;
}

function clampNormalCursor(state: EditorState): number | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const line = lineAt(state.doc, selection.head);
  if (!line) return null;
  const column = lineOffset(line, selection.head);
  if (column >= line.text.length && line.text.length > 0) {
    return positionAt(line, line.text.length - 1);
  }
  return null;
}

/**
 * Modal Vim editing for the block editor. The plugin owns only modal state and
 * a small per-view session; every edit is an ordinary ProseMirror transaction,
 * so history, the schema, remote merges, and the save pipeline stay in charge.
 * Register it ahead of the product keymaps: in normal mode it swallows keys
 * before they can type.
 */
export function createVimPlugin(host: VimHost): Plugin<VimPluginState> {
  const session: VimSession = {
    keys: [],
    prompt: null,
    noteKey: null,
    macro: null,
    insertCapture: null,
    replaying: false,
    countOverride: null,
    message: null,
    desiredColumn: null,
    desiredX: null,
    lastVisual: null,
    marks: new Map(),
    lastJumpPos: null,
    jumpList: [],
    jumpIndex: 0,
    lastInsertPos: null,
    insertOneShot: false,
    replaceHistory: [],
  };
  const ctx: VimContext = { host, session };
  let statusElement: HTMLElement | null = null;
  let badgeElement: HTMLElement | null = null;
  let detailElement: HTMLElement | null = null;
  let render: () => void = () => undefined;

  function resetSession(): void {
    session.keys = [];
    session.prompt = null;
    session.insertCapture = null;
    session.macro = null;
    session.message = null;
    session.marks.clear();
    session.lastJumpPos = null;
    session.jumpList = [];
    session.jumpIndex = 0;
    session.lastInsertPos = null;
    session.insertOneShot = false;
    session.replaceHistory = [];
    forgetColumn(ctx);
  }

  let lastEnabled: boolean | null = null;
  let lastMode: VimMode | null = null;
  let lastDetail: string | null = null;
  let lastPromptFlag: string | null = null;
  let lastDomNormal: boolean | null = null;
  let lastDomMode: string | null = null;

  function renderStatus(view: EditorView): void {
    if (!statusElement) return;
    const enabled = host.enabled();
    if (enabled !== lastEnabled) {
      statusElement.hidden = !enabled;
      lastEnabled = enabled;
    }
    if (!enabled) return;
    const current = mode(ctx, view.state);
    if (current !== lastMode) {
      statusElement.dataset.mode = current;
      const label = modeLabel(current);
      if (badgeElement) {
        badgeElement.dataset.mode = label;
        badgeElement.textContent = label;
      }
      lastMode = current;
    }
    const parts: string[] = [];
    if (session.prompt) parts.push(`${session.prompt.prefix}${session.prompt.text}`);
    else if (session.message) parts.push(session.message);
    else if (session.keys.length > 0) parts.push(describePendingKeys(session.keys));
    if (session.macro) parts.push(t("editor.recordingMacro", { register: session.macro.register }));
    const detailText = parts.join("  ");
    if (detailText !== lastDetail) {
      if (detailElement) detailElement.textContent = detailText;
      lastDetail = detailText;
    }
    const promptFlag = session.prompt ? "true" : "false";
    if (promptFlag !== lastPromptFlag) {
      statusElement.dataset.prompt = promptFlag;
      lastPromptFlag = promptFlag;
    }
  }

  const plugin: Plugin<VimPluginState> = new Plugin<VimPluginState>({
    key: vimPluginKey,
    state: {
      init: () => ({ ...INITIAL_STATE }),
      apply(tr, previous) {
        const change = tr.getMeta(vimPluginKey) as VimMeta | undefined;
        if (tr.docChanged) {
          if (session.marks.size > 0) {
            for (const [name, pos] of session.marks) {
              session.marks.set(name, tr.mapping.map(pos));
            }
          }
          if (session.lastInsertPos !== null) {
            session.lastInsertPos = tr.mapping.map(session.lastInsertPos);
          }
          if (session.lastJumpPos !== null) {
            session.lastJumpPos = tr.mapping.map(session.lastJumpPos);
          }
          if (session.jumpList.length > 0) {
            for (let index = 0; index < session.jumpList.length; index += 1) {
              session.jumpList[index] = tr.mapping.map(session.jumpList[index]!);
            }
          }
        }
        if (change) {
          return { ...previous, ...change, initialized: true };
        }
        let next = previous;
        if (tr.docChanged && (next.mode === "visual" || next.mode === "visual-line")) {
          const anchor = tr.mapping.map(next.visualAnchor);
          const head = tr.mapping.map(next.visualHead);
          if (anchor !== next.visualAnchor || head !== next.visualHead) {
            next = { ...next, visualAnchor: anchor, visualHead: head };
          }
        }
        if (tr.selectionSet && host.enabled()) {
          const { selection } = tr;
          const effective = next.initialized ? next.mode : "normal";
          const visual = effective === "visual" || effective === "visual-line";
          if (visual && selection.empty) {
            next = { ...next, mode: "normal", initialized: true };
          } else if (
            effective === "normal" &&
            !selection.empty &&
            selection instanceof TextSelection
          ) {
            next = {
              ...next,
              mode: "visual",
              visualAnchor: selection.anchor,
              visualHead:
                selection.head > selection.anchor
                  ? Math.max(selection.anchor, selection.head - 1)
                  : selection.head,
              initialized: true,
            };
          }
        }
        return next;
      },
    },
    appendTransaction(_transactions, _oldState, newState) {
      if (!host.enabled() || mode(ctx, newState) !== "normal") return null;
      const clamped = clampNormalCursor(newState);
      if (clamped === null) return null;
      return meta(newState.tr.setSelection(TextSelection.create(newState.doc, clamped)));
    },
    props: {
      handleKeyDown(view, event) {
        if (!host.enabled()) return false;
        const current = mode(ctx, view.state);
        const key = vimKeyFromEvent(event);
        if (current === "insert") {
          if (key === "<Esc>") {
            if (session.macro && !session.replaying)
              session.macro.tokens.push({ kind: "key", key });
            exitInsert(ctx, view);
            render();
            return true;
          }
          if (key && handleInsertControlKey(ctx, view, key)) {
            render();
            return true;
          }
          if (key && INSERT_RECORDED_KEYS.has(key) && !session.replaying) {
            session.insertCapture?.push({ kind: "key", key });
            session.macro?.tokens.push({ kind: "key", key });
          }
          return false;
        }
        if (current === "replace") {
          if (key === "<Esc>" || key === "<C-c>") {
            if (session.macro && !session.replaying)
              session.macro.tokens.push({ kind: "key", key: "<Esc>" });
            exitReplace(ctx, view);
            render();
            return true;
          }
          if (key === "<BS>" || key === "<C-h>") {
            if (!session.replaying) {
              session.insertCapture?.push({ kind: "key", key: "<BS>" });
              session.macro?.tokens.push({ kind: "key", key: "<BS>" });
            }
            handleReplaceBackspace(ctx, view);
            render();
            return true;
          }
          if (key === "<CR>") {
            if (!session.replaying) {
              session.insertCapture?.push({ kind: "key", key });
              session.macro?.tokens.push({ kind: "key", key });
            }
            return false;
          }
          if (
            key &&
            (key === "<Left>" || key === "<Right>" || key === "<Up>" || key === "<Down>")
          ) {
            return false;
          }
          if (key && key.startsWith("<C-")) return false;
          return false;
        }
        if (key === null) return false;
        if (key.startsWith("<C-") && !VIM_CONTROL_KEYS.has(key)) return false;
        if (key === "<Tab>") return false;
        if (session.prompt) {
          handlePromptKey(ctx, view, key);
          render();
          return true;
        }
        feedKey(ctx, view, key);
        render();
        return true;
      },
      handleTextInput(view, _from, _to, text) {
        if (!host.enabled()) return false;
        const current = mode(ctx, view.state);
        if (current === "replace") {
          if (!session.replaying) {
            session.insertCapture?.push({ kind: "text", text });
            session.macro?.tokens.push({ kind: "text", text });
          }
          handleReplaceText(ctx, view, text);
          render();
          return true;
        }
        if (current !== "insert") return true;
        if (!session.replaying) {
          session.insertCapture?.push({ kind: "text", text });
          session.macro?.tokens.push({ kind: "text", text });
        }
        return false;
      },
      decorations(state) {
        if (!host.enabled()) return null;
        const current = mode(ctx, state);
        if (current === "insert") return null;
        const vim = pluginState(state);
        const cursor = cursorOf(state, vim, current);
        const line = lineAt(state.doc, cursor);
        if (!line) return null;
        const column = lineOffset(line, cursor);
        if (hasCharacterAt(line, column)) {
          const pos = positionAt(line, column);
          const next = positionAt(line, column + 1);
          const isText = next === pos + 1 && line.text[column] !== "￼";
          return DecorationSet.create(state.doc, [
            isText
              ? Decoration.inline(pos, next, { class: "vim-cursor" })
              : Decoration.node(pos, next, { class: "vim-cursor-node" }),
          ]);
        }
        return DecorationSet.create(state.doc, [
          Decoration.widget(
            cursor,
            () => {
              const marker = document.createElement("span");
              marker.className = "vim-cursor-eol";
              return marker;
            },
            { side: 1, key: "vim-cursor-eol" },
          ),
        ]);
      },
    },
    view(view) {
      statusElement = document.createElement("div");
      statusElement.className = "vim-status";
      statusElement.setAttribute("role", "status");
      statusElement.setAttribute("aria-live", "polite");
      badgeElement = document.createElement("span");
      badgeElement.className = "vim-mode-badge";
      detailElement = document.createElement("span");
      detailElement.className = "vim-status-detail";
      statusElement.append(badgeElement, detailElement);
      view.dom.parentElement?.appendChild(statusElement);
      lastEnabled = null;
      lastMode = null;
      lastDetail = null;
      lastPromptFlag = null;
      lastDomNormal = null;
      lastDomMode = null;
      function syncDom() {
        const enabled = host.enabled();
        const current = mode(ctx, view.state);
        const isNormal = current !== "insert";
        if (isNormal !== lastDomNormal) {
          view.dom.classList.toggle("vim-normal", isNormal);
          lastDomNormal = isNormal;
        }
        const domMode = enabled ? current : "off";
        if (domMode !== lastDomMode) {
          view.dom.dataset.vimMode = domMode;
          lastDomMode = domMode;
        }
      }
      render = () => {
        syncDom();
        renderStatus(view);
      };
      session.noteKey = host.noteKey();
      render();
      return {
        update() {
          const noteKey = host.noteKey();
          if (noteKey !== session.noteKey) {
            session.noteKey = noteKey;
            resetSession();
          }
          render();
        },
        destroy() {
          statusElement?.remove();
          statusElement = null;
          badgeElement = null;
          detailElement = null;
          render = () => undefined;
        },
      };
    },
  });

  return plugin;
}

/** Test seam: forgets registers of repeat state shared across views. */
export function resetVimSharedState(): void {
  shared.lastFind = null;
  shared.lastSearch = null;
  shared.lastChange = null;
  shared.lastSubstitute = null;
  shared.macros.clear();
  shared.lastMacro = null;
}

export function lastVimChangeKeys(): readonly string[] | null {
  return shared.lastChange?.keys ?? null;
}

export { writeRegister, readRegister };
