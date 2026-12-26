import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import type { CachedNote } from "../document/cached-note";
import { type DocumentLineIndex, buildDocumentLineIndex } from "./document-lines";

export type JumpTarget =
  | { kind: "display-rows" }
  | { kind: "markdown-lines"; document: ProseMirrorNode; index: DocumentLineIndex };

export const DISPLAY_ROWS_TARGET: JumpTarget = { kind: "display-rows" };

type MarkdownLineJumpTarget = Extract<JumpTarget, { kind: "markdown-lines" }>;

export function boundedJumpTarget(
  entry: CachedNote | null,
  storedMarkdown: (entry: CachedNote | null, document: ProseMirrorNode) => string | undefined,
): MarkdownLineJumpTarget | null {
  if (!entry?.bounded) {
    return null;
  }
  const document = entry.bounded.fullDocument();
  return {
    kind: "markdown-lines",
    document,
    index: buildDocumentLineIndex(document, storedMarkdown(entry, document)),
  };
}

export function readSelection(state: EditorState, windowStart: number) {
  const { $from } = state.selection;
  return {
    blockIndex: windowStart + $from.index(0),
    offset: $from.depth === 0 ? 0 : $from.pos - $from.start(1),
  };
}
