import { InputRule } from "prosemirror-inputrules";
import type { Node as ProseMirrorNode, NodeSpec, NodeType } from "prosemirror-model";
import { type Command, type EditorState, Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { t } from "@/shared/i18n/translate";

export type CalloutFold = "" | "+" | "-";

type CalloutTone = "info" | "tip" | "warning" | "danger" | "neutral";

// Obsidian's callout types and aliases; any other name keeps the info tone.
const CALLOUT_TONES: ReadonlyMap<string, CalloutTone> = new Map([
  ["tip", "tip"],
  ["hint", "tip"],
  ["important", "tip"],
  ["success", "tip"],
  ["check", "tip"],
  ["done", "tip"],
  ["question", "warning"],
  ["help", "warning"],
  ["faq", "warning"],
  ["warning", "warning"],
  ["caution", "warning"],
  ["attention", "warning"],
  ["failure", "danger"],
  ["fail", "danger"],
  ["missing", "danger"],
  ["danger", "danger"],
  ["error", "danger"],
  ["bug", "danger"],
  ["example", "neutral"],
  ["quote", "neutral"],
  ["cite", "neutral"],
]);

const CALLOUT_KIND = /^[A-Za-z][\w-]{0,39}$/;

/**
 * @name calloutLabel
 * @description The name shown for a callout kind.
 *
 * @example
 * calloutLabel("WARNING"); // "Warning"
 */
export function calloutLabel(kind: string): string {
  const lower = kind.toLowerCase();
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
}

function calloutFold(value: string | null | undefined): CalloutFold {
  return value === "+" || value === "-" ? value : "";
}

/**
 * A callout is a blockquote whose first line is `[!kind]`. Its first paragraph
 * is the optional title and the rest is the body, so every editing command that
 * works on paragraphs works on both (ADR-0083).
 */
export const calloutSpec: NodeSpec = {
  content: "paragraph block*",
  group: "block",
  defining: true,
  attrs: {
    kind: { default: "note" },
    fold: { default: "" },
  },
  toDOM: (node) => {
    const kind = String(node.attrs.kind);
    const fold = calloutFold(node.attrs.fold);
    const label = calloutLabel(kind);
    const collapsed = fold === "-";
    const marker = fold
      ? ([
          "button",
          {
            class: "callout-marker",
            type: "button",
            contenteditable: "false",
            "aria-expanded": collapsed ? "false" : "true",
            "aria-label": t(collapsed ? "editor.expandCallout" : "editor.collapseCallout", {
              label,
            }),
            "aria-keyshortcuts": "Alt+Enter",
          },
        ] as const)
      : ([
          "span",
          {
            class: "callout-marker",
            contenteditable: "false",
            role: "img",
            "aria-label": t("editor.calloutLabel", { label }),
          },
        ] as const);
    return [
      "div",
      {
        class: "callout",
        "data-callout": kind,
        "data-callout-tone": CALLOUT_TONES.get(kind.toLowerCase()) ?? "info",
        "data-callout-fold": fold || null,
      },
      marker,
      ["span", { class: "callout-kind", contenteditable: "false", "aria-hidden": "true" }, label],
      ["div", { class: "callout-content" }, 0],
    ];
  },
  parseDOM: [
    {
      tag: "div[data-callout]",
      priority: 60,
      contentElement: ".callout-content",
      getAttrs: (dom) => {
        const kind = dom.getAttribute("data-callout") ?? "";
        return {
          kind: CALLOUT_KIND.test(kind) ? kind : "note",
          fold: calloutFold(dom.getAttribute("data-callout-fold")),
        };
      },
    },
  ],
};

type FoundCallout = { node: ProseMirrorNode; position: number; depth: number };

function calloutAtSelection(state: EditorState): FoundCallout | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "callout") return { node, position: $from.before(depth), depth };
  }
  return null;
}

function inCalloutTitle(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  return (
    $from.depth > 1 &&
    $from.node(-1).type.name === "callout" &&
    $from.index(-1) === 0 &&
    $from.sameParent($to)
  );
}

function requiredType(state: EditorState, name: string): NodeType {
  const type = state.schema.nodes[name];
  if (!type) throw new Error(`product schema is missing node ${name}`);
  return type;
}

/**
 * @name insertCallout
 * @description Turns the block under the caret into a callout of `kind`, or
 * changes the kind of the callout the caret is already in.
 *
 * @example
 * insertCallout("warning")(view.state, view.dispatch);
 */
export function insertCallout(kind: string): Command {
  return (state, dispatch) => {
    const current = calloutAtSelection(state);
    if (current) {
      dispatch?.(
        state.tr
          .setNodeMarkup(current.position, undefined, { ...current.node.attrs, kind })
          .scrollIntoView(),
      );
      return true;
    }
    const callout = requiredType(state, "callout");
    const paragraph = requiredType(state, "paragraph");
    const { $from, $to } = state.selection;
    const range = $from.blockRange($to);
    if (!range || !range.parent.canReplaceWith(range.startIndex, range.endIndex, callout)) {
      return false;
    }
    const blocks: ProseMirrorNode[] = [];
    for (let index = range.startIndex; index < range.endIndex; index += 1) {
      blocks.push(range.parent.child(index));
    }
    const empty =
      blocks.length === 1 && blocks[0]?.type === paragraph && blocks[0].content.size === 0;
    const node = callout.create({ kind }, [
      paragraph.create(),
      ...(empty ? [paragraph.create()] : blocks),
    ]);
    if (!dispatch) return true;
    const offset = state.selection.from - range.start;
    const tr = state.tr.replaceWith(range.start, range.end, node);
    const target = empty ? range.start + 2 : range.start + 3 + offset;
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(target))).scrollIntoView());
    return true;
  };
}

/** Enter in a callout title moves on to the body instead of breaking the title line. */
export const calloutTitleEnter: Command = (state, dispatch) => {
  if (!inCalloutTitle(state)) return false;
  if (dispatch) {
    const callout = calloutAtSelection(state);
    const tr = state.tr.deleteSelection();
    if (callout && callout.node.attrs.fold === "-") {
      tr.setNodeMarkup(callout.position, undefined, { ...callout.node.attrs, fold: "+" });
    }
    dispatch(tr.split(tr.selection.from).scrollIntoView());
  }
  return true;
};

/** Backspace at the start of the title removes the callout and keeps its text. */
export const unwrapCalloutOnBackspace: Command = (state, dispatch) => {
  if (!state.selection.empty || !inCalloutTitle(state)) return false;
  if (state.selection.$from.parentOffset !== 0) return false;
  const callout = calloutAtSelection(state);
  if (!callout) return false;
  if (dispatch) {
    const { node, position } = callout;
    const title = node.firstChild;
    const content =
      title && title.content.size === 0 && node.childCount > 1
        ? node.content.cut(title.nodeSize)
        : node.content;
    const tr = state.tr.replaceWith(position, position + node.nodeSize, content);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1))).scrollIntoView());
  }
  return true;
};

function foldTransaction(state: EditorState, position: number, node: ProseMirrorNode) {
  const fold: CalloutFold = node.attrs.fold === "-" ? "+" : "-";
  const tr = state.tr.setNodeMarkup(position, undefined, { ...node.attrs, fold });
  const title = node.firstChild;
  if (
    fold === "-" &&
    title &&
    state.selection.from >= position + 1 + title.nodeSize &&
    state.selection.to < position + node.nodeSize
  ) {
    tr.setSelection(TextSelection.near(tr.doc.resolve(position + title.nodeSize), -1));
  }
  return tr;
}

/** Alt+Enter folds or unfolds the callout under the caret, making it foldable. */
export const toggleCalloutFold: Command = (state, dispatch) => {
  const callout = calloutAtSelection(state);
  if (!callout) return false;
  dispatch?.(foldTransaction(state, callout.position, callout.node));
  return true;
};

export function calloutInputRule(): InputRule {
  return new InputRule(/^\[!([A-Za-z][\w-]{0,39})\]([+-]?)\s$/, (state, match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.depth < 2 || $start.node(-1).type.name !== "blockquote") return null;
    if ($start.index(-1) !== 0 || $start.parent.type.name !== "paragraph") return null;
    const tr = state.tr.delete(start, end);
    tr.setNodeMarkup($start.before(-1), requiredType(state, "callout"), {
      kind: match[1] ?? "note",
      fold: calloutFold(match[2]),
    });
    return tr;
  });
}

function toggleCalloutAtDom(view: EditorView, target: HTMLElement): boolean {
  const $position = view.state.doc.resolve(view.posAtDOM(target, 0));
  for (let depth = $position.depth; depth > 0; depth -= 1) {
    const node = $position.node(depth);
    if (node.type.name !== "callout") continue;
    view.dispatch(foldTransaction(view.state, $position.before(depth), node));
    return true;
  }
  return false;
}

function foldButton(target: EventTarget | null): HTMLElement | null {
  return target && target instanceof HTMLElement && target.matches("button.callout-marker")
    ? target
    : null;
}

export function createCalloutPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        click(view, event) {
          const button = foldButton(event.target);
          if (!button || !view.editable) return false;
          event.preventDefault();
          return toggleCalloutAtDom(view, button);
        },
      },
      handleKeyDown(view, event) {
        const button = foldButton(event.target);
        if (!button || !view.editable || (event.key !== "Enter" && event.key !== " ")) {
          return false;
        }
        event.preventDefault();
        return toggleCalloutAtDom(view, button);
      },
    },
  });
}
