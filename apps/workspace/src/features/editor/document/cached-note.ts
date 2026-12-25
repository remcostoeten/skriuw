import { STARTER_TITLE } from "@/features/notes/title";
import type { DocumentRecord } from "@skriuw/renderer-core/store/types";
import { DOMSerializer, type Node as ProseMirrorNode } from "prosemirror-model";
import { EditorState, type Plugin, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { deriveTitle } from "../note-title";
import { productSchema } from "../schema";
import { createSearchPlugin } from "../search/plugin";
import { type BoundedDocument, createBoundedDocument, shouldUseBoundedEditor } from "./bounded";

export type CachedNote = {
  state: EditorState;
  revision: number;
  /** The last document this device knew to be durable; the merge base for remote changes. */
  baseDoc: ProseMirrorNode;
  /** The store record identity this entry already reflects, so acks never read as remote edits. */
  seenJson: unknown;
  bounded: BoundedDocument | null;
  searchState: EditorState | null;
  scrollTop: number;
  wholeSelected: boolean;
  derivedTitle: string;
};

export function emptyDocument(): ProseMirrorNode {
  return productSchema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph" }] });
}

export function createEditorState(
  document: ProseMirrorNode,
  plugins: readonly Plugin[],
): EditorState {
  return EditorState.create({
    doc: document,
    plugins,
  });
}

export function createSearchState(document: ProseMirrorNode): EditorState {
  return EditorState.create({ doc: document, plugins: [createSearchPlugin()] });
}

export function createCachedNote(
  record: DocumentRecord,
  document: ProseMirrorNode,
  extraPlugins: readonly Plugin[],
  viewportHeight: number,
): CachedNote {
  const bounded = shouldUseBoundedEditor(document) ? createBoundedDocument(document) : null;
  bounded?.narrowWindow(0, viewportHeight);
  return {
    state: createEditorState(bounded?.windowDocument() ?? document, extraPlugins),
    revision: record.revision,
    baseDoc: document,
    seenJson: record.documentJson,
    bounded,
    searchState: null,
    scrollTop: 0,
    wholeSelected: false,
    derivedTitle: deriveTitle(document),
  };
}

function isStarterDocument(document: ProseMirrorNode): boolean {
  const first = document.firstChild;
  return (
    first !== null &&
    first.type.name === "heading" &&
    document.childCount <= 2 &&
    document.textContent === STARTER_TITLE
  );
}

/**
 * A freshly created note opens with its "Untitled" heading selected so typing
 * immediately replaces the placeholder title. Applied outside
 * dispatchTransaction on purpose: the programmatic selection must not open the
 * bubble menu.
 */
export function selectStarterTitle(view: EditorView, entry: CachedNote): void {
  const document = view.state.doc;
  const first = document.firstChild;
  if (!first || !isStarterDocument(document)) return;
  const next = view.state.apply(
    view.state.tr.setSelection(TextSelection.create(document, 1, 1 + first.content.size)),
  );
  view.updateState(next);
  entry.state = next;
}

export function fullDocumentText(document: ProseMirrorNode): string {
  return document.textBetween(0, document.content.size, "\n\n", (leaf) =>
    leaf.type === productSchema.nodes.hard_break ? "\n" : "",
  );
}

export function fullDocumentHtml(document: ProseMirrorNode): string {
  const container = window.document.createElement("div");
  container.append(DOMSerializer.fromSchema(productSchema).serializeFragment(document.content));
  return container.innerHTML;
}
