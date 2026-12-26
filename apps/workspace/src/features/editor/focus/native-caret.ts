import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

export const NATIVE_CARET_BLOCK_CLASS = "native-caret-block";

const nativeCaretKey = new PluginKey("native-caret-block");

/**
 * @name createNativeCaretPlugin
 * @description Marks the textblock holding the caret, so the style that hides a
 * lingering WebKit caret on blur can name that block alone. Hiding it from the
 * editor root instead restyles every rendered block on each focus change,
 * because `caret-color` is inherited.
 *
 * @example
 * createNativeCaretPlugin();
 */
export function createNativeCaretPlugin(): Plugin {
  let cachedDoc: ProseMirrorNode | null = null;
  let cachedFrom = -1;
  let cachedSet = DecorationSet.empty;
  return new Plugin({
    key: nativeCaretKey,
    props: {
      decorations: (state) => {
        const { $head } = state.selection;
        if ($head.depth === 0 || !$head.parent.isTextblock) {
          return null;
        }
        const from = $head.before();
        if (cachedDoc !== state.doc || cachedFrom !== from) {
          cachedDoc = state.doc;
          cachedFrom = from;
          cachedSet = DecorationSet.create(state.doc, [
            Decoration.node(from, from + $head.parent.nodeSize, {
              class: NATIVE_CARET_BLOCK_CLASS,
            }),
          ]);
        }
        return cachedSet;
      },
    },
  });
}
