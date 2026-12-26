import type { EditorView } from "prosemirror-view";
import type { VimKeyEvent } from "./keys";
import { vimPluginKey } from "./state";

const DOM_KEY_NAMES: Record<string, { key: string; keyCode: number }> = {
  "<CR>": { key: "Enter", keyCode: 13 },
  "<BS>": { key: "Backspace", keyCode: 8 },
  "<Tab>": { key: "Tab", keyCode: 9 },
  "<Del>": { key: "Delete", keyCode: 46 },
  "<Left>": { key: "ArrowLeft", keyCode: 37 },
  "<Right>": { key: "ArrowRight", keyCode: 39 },
  "<Up>": { key: "ArrowUp", keyCode: 38 },
  "<Down>": { key: "ArrowDown", keyCode: 40 },
};

function domEventForKey(key: string): VimKeyEvent & { keyCode: number; preventDefault(): void } {
  const named = DOM_KEY_NAMES[key];
  return {
    key: named?.key ?? key,
    keyCode: named?.keyCode ?? 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: () => undefined,
  };
}

export function runEditorKey(view: EditorView, key: string): boolean {
  const event = domEventForKey(key);
  const plugins = view.state.plugins;
  const start = plugins.findIndex((candidate) => candidate.spec.key === vimPluginKey) + 1;
  for (let index = start; index < plugins.length; index += 1) {
    const candidate = plugins[index];
    const handler = candidate?.props.handleKeyDown;
    if (candidate && handler && handler.call(candidate, view, event as KeyboardEvent)) return true;
  }
  return false;
}
