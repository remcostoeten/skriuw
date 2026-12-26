import { InputRule } from "prosemirror-inputrules";
import type { Node as ProseMirrorNode, NodeSpec, NodeType } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { t } from "@/shared/i18n/translate";

export const footnoteRefSpec: NodeSpec = {
  inline: true,
  group: "inline",
  atom: true,
  attrs: {
    label: { default: "1" },
  },
  toDOM: (node) => {
    const label = String(node.attrs.label);
    return [
      "sup",
      {
        class: "footnote-ref",
        "data-footnote-ref": label,
        "aria-label": t("editor.footnoteLabel", { label }),
      },
      label,
    ];
  },
  parseDOM: [
    {
      tag: "sup[data-footnote-ref]",
      priority: 60,
      getAttrs: (dom) => ({ label: dom.getAttribute("data-footnote-ref") || "1" }),
    },
  ],
};

export const footnoteDefSpec: NodeSpec = {
  content: "block+",
  group: "block",
  defining: true,
  attrs: {
    label: { default: "1" },
  },
  toDOM: (node) => {
    const label = String(node.attrs.label);
    return [
      "div",
      { class: "footnote-def", "data-footnote-def": label },
      [
        "button",
        {
          class: "footnote-back",
          type: "button",
          contenteditable: "false",
          "aria-label": t("editor.footnoteBack", { label }),
          "aria-keyshortcuts": "Alt+Enter",
        },
        label,
      ],
      ["div", { class: "footnote-content" }, 0],
    ];
  },
  parseDOM: [
    {
      tag: "div[data-footnote-def]",
      priority: 60,
      contentElement: ".footnote-content",
      getAttrs: (dom) => ({ label: dom.getAttribute("data-footnote-def") || "1" }),
    },
  ],
};

function requiredType(state: EditorState, name: string): NodeType {
  const type = state.schema.nodes[name];
  if (!type) throw new Error(`product schema is missing node ${name}`);
  return type;
}

function findFootnote(
  document: ProseMirrorNode,
  type: "footnote_ref" | "footnote_def",
  label: string,
): number | null {
  let found: number | null = null;
  document.descendants((node, position) => {
    if (found !== null) return false;
    if (node.type.name === type && node.attrs.label === label) {
      found = position;
      return false;
    }
    return true;
  });
  return found;
}

function nextFootnoteLabel(document: ProseMirrorNode): string {
  let highest = 0;
  document.descendants((node) => {
    if (node.type.name === "footnote_ref" || node.type.name === "footnote_def") {
      const value = Number(node.attrs.label);
      if (Number.isInteger(value) && value > highest) highest = value;
    }
    return true;
  });
  return String(highest + 1);
}

/**
 * @name insertFootnote
 * @description Puts a footnote reference at the caret, adds its definition at
 * the end of the note and moves the caret there.
 *
 * @example
 * insertFootnote(view.state, view.dispatch);
 */
export const insertFootnote: Command = (state, dispatch) => {
  const reference = requiredType(state, "footnote_ref");
  const definition = requiredType(state, "footnote_def");
  const paragraph = requiredType(state, "paragraph");
  const { $to } = state.selection;
  if (
    !$to.parent.isTextblock ||
    $to.parent.type.spec.code ||
    !$to.parent.canReplaceWith($to.index(), $to.index(), reference)
  ) {
    return false;
  }
  if (dispatch) {
    const label = nextFootnoteLabel(state.doc);
    const tr = state.tr.insert($to.pos, reference.create({ label }));
    const end = tr.doc.content.size;
    tr.insert(end, definition.create({ label }, paragraph.create()));
    dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView());
  }
  return true;
};

/** Enter on a selected reference moves the caret into its definition. */
export const followFootnote: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== "footnote_ref") {
    return false;
  }
  const position = findFootnote(state.doc, "footnote_def", String(selection.node.attrs.label));
  if (position === null) return false;
  dispatch?.(
    state.tr.setSelection(TextSelection.near(state.doc.resolve(position + 1), 1)).scrollIntoView(),
  );
  return true;
};

function returnTransaction(state: EditorState, label: string) {
  const position = findFootnote(state.doc, "footnote_ref", label);
  if (position === null) return null;
  return state.tr.setSelection(TextSelection.create(state.doc, position + 1)).scrollIntoView();
}

/** Alt+Enter inside a definition returns to the first reference to it. */
export const returnFromFootnote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name !== "footnote_def") continue;
    const tr = returnTransaction(state, String(node.attrs.label));
    if (!tr) return false;
    dispatch?.(tr);
    return true;
  }
  return false;
};

export function footnoteRefInputRule(): InputRule {
  // Not at a line start, where the same characters are about to become a definition.
  return new InputRule(/(?<=[^\ufffc])\[\^([^\s\][]{1,64})\]$/, (state, match, start, end) => {
    if (state.doc.resolve(start).parent.type.spec.code) return null;
    const reference = requiredType(state, "footnote_ref");
    return state.tr.replaceRangeWith(start, end, reference.create({ label: match[1] }));
  });
}

function footnoteTarget(target: EventTarget | null, selector: string): HTMLElement | null {
  return target && target instanceof HTMLElement && target.matches(selector) ? target : null;
}

function followFromDom(view: EditorView, target: EventTarget | null): boolean {
  const reference = footnoteTarget(target, "sup.footnote-ref");
  if (reference) {
    const position = findFootnote(
      view.state.doc,
      "footnote_def",
      reference.getAttribute("data-footnote-ref") ?? "",
    );
    if (position === null) return false;
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.near(view.state.doc.resolve(position + 1), 1))
        .scrollIntoView(),
    );
    view.focus();
    return true;
  }
  const back = footnoteTarget(target, "button.footnote-back");
  if (!back) return false;
  const tr = returnTransaction(view.state, back.textContent ?? "");
  if (!tr) return false;
  view.dispatch(tr);
  view.focus();
  return true;
}

export function createFootnotePlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        click(view, event) {
          if (!followFromDom(view, event.target)) return false;
          event.preventDefault();
          return true;
        },
      },
      handleKeyDown(view, event) {
        if (event.key !== "Enter" && event.key !== " ") return false;
        if (!footnoteTarget(event.target, "button.footnote-back")) return false;
        event.preventDefault();
        return followFromDom(view, event.target);
      },
    },
  });
}
