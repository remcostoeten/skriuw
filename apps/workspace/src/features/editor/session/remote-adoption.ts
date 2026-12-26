import type { DocumentRecord } from "@skriuw/renderer-core/store/types";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { setNoteAnnotationDecorations } from "../annotations/decorations";
import { createBoundedDocument, shouldUseBoundedEditor } from "../document/bounded";
import { type CachedNote, createEditorState } from "../document/cached-note";
import { buildRemoteTr, mergeDocuments } from "../document/remote-merge";
import { keepUnsavedDraft } from "../document/unsaved-drafts";
import { serializeProductMarkdown } from "../schema";
import { isReadableDocument } from "../schema/stored-document";
import { carryVimState } from "../vim/plugin";
import type { BoundedWindow } from "./bounded-window";
import type { EditorSession } from "./session";

export function createRemoteAdoption(
  session: EditorSession,
  boundedWindow: BoundedWindow,
  schedulePendingSave: () => void,
) {
  /**
   * Turns the editor's document into `target` through a remote transaction so
   * plugin state, decorations and undo history map across; a detached entry
   * applies it to its cached state, the entry on screen dispatches it so the
   * view and menus follow. Only when no step can express the change is the
   * state rebuilt.
   */
  function applyToEntry(entry: CachedNote, target: ProseMirrorNode, onScreen: boolean): void {
    const view = session.view;
    const application = buildRemoteTr(entry.state, target);
    if (application.kind === "unchanged") return;
    if (application.kind === "transaction") {
      if (onScreen && view) view.dispatch(application.tr);
      else entry.state = entry.state.apply(application.tr);
      return;
    }
    const head = Math.min(entry.state.selection.head, target.content.size);
    const rebuilt = carryVimState(entry.state, createEditorState(target, session.plugins));
    entry.state = rebuilt.apply(
      rebuilt.tr.setSelection(TextSelection.near(rebuilt.doc.resolve(head))),
    );
    if (onScreen && view) {
      view.updateState(entry.state);
      setNoteAnnotationDecorations(view, session.activeNoteId, session.annotationInputs);
      entry.state = view.state;
    }
  }

  function installDocument(
    noteId: string,
    entry: CachedNote,
    document: ProseMirrorNode,
    base: ProseMirrorNode,
  ): void {
    const view = session.view;
    const onScreen = session.activeNoteId === noteId && view !== null;
    entry.baseDoc = base;
    entry.wholeSelected = false;
    if (entry.bounded) {
      if (!shouldUseBoundedEditor(document)) {
        entry.bounded = null;
        entry.searchState = null;
        applyToEntry(entry, document, onScreen);
        if (onScreen) boundedWindow.syncSurface(entry);
        return;
      }
      const windowChanged = entry.bounded.adoptRemoteDocument(document);
      if (onScreen && session.search?.searchOpen) boundedWindow.rebuildSearchState(entry);
      else entry.searchState = null;
      if (windowChanged) applyToEntry(entry, entry.bounded.windowDocument(), onScreen);
      if (onScreen) boundedWindow.syncSurface(entry);
      return;
    }
    if (shouldUseBoundedEditor(document)) {
      entry.bounded = createBoundedDocument(document);
      entry.searchState = null;
      if (onScreen) boundedWindow.install(entry, view?.hasFocus() ?? false);
      else entry.state = createEditorState(entry.bounded.windowDocument(), session.plugins);
      return;
    }
    applyToEntry(entry, document, onScreen);
    if (onScreen) boundedWindow.syncSurface(entry);
  }

  function releaseUnreadable(noteId: string, entry: CachedNote): void {
    if (session.dirtyNoteIds.delete(noteId)) {
      const draft = entry.bounded?.fullDocument() ?? entry.state.doc;
      keepUnsavedDraft(session.store, noteId, serializeProductMarkdown(draft));
    }
    session.cache.delete(noteId);
  }

  /**
   * Brings a cached note in line with a store record that changed underneath
   * it. A record the entry already produced (its own staged save, or the
   * acknowledgement bumping its revision) only moves the revision. Anything
   * else is a remote write: a clean detached entry is simply dropped, a clean
   * visible one adopts the document in place, and a dirty one merges at block
   * granularity and stays dirty so the merged body is saved. While the user
   * is composing text the change waits for the composition to end.
   */
  function adoptRecord(noteId: string, record: DocumentRecord): void {
    const entry = session.cache.peek(noteId);
    if (!entry) return;
    if (record.documentJson === entry.seenJson) {
      entry.revision = record.revision;
      return;
    }
    if (!isReadableDocument(record.documentJson)) {
      releaseUnreadable(noteId, entry);
      return;
    }
    const onScreen = session.activeNoteId === noteId && session.view !== null;
    if (onScreen && session.composing) {
      session.pendingRemoteNoteId = noteId;
      return;
    }
    entry.seenJson = record.documentJson;
    entry.revision = record.revision;
    const incoming = session.preparedDocuments.documentFor(record);
    const current = entry.bounded?.fullDocument() ?? entry.state.doc;
    if (!session.dirtyNoteIds.has(noteId)) {
      if (current.eq(incoming)) {
        entry.baseDoc = incoming;
        return;
      }
      if (!onScreen) {
        session.cache.delete(noteId);
        return;
      }
      installDocument(noteId, entry, incoming, incoming);
      return;
    }
    const merged = mergeDocuments(entry.baseDoc, current, incoming);
    installDocument(noteId, entry, merged, incoming);
    if (onScreen) schedulePendingSave();
  }

  return { adoptRecord };
}
