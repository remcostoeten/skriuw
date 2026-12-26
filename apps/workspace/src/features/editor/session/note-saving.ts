import { commitOperations, isRevisionConflict } from "@/store/commit";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import type { DocumentRecord } from "@skriuw/renderer-core/store/types";
import { keepUnsavedDraft } from "../document/unsaved-drafts";
import { deriveTitle } from "../note-title";
import { saveWithConflictRetry } from "../persistence/save-retry";
import { SaveSequencer } from "../persistence/save-sequencer";
import {
  SAVE_CONFLICT_RETRIES,
  SAVE_DEBOUNCE_MS,
  SaveAttemptError,
  afterNextPaint,
} from "../persistence/save-timing";
import { countWords, serializeProductMarkdown } from "../schema";
import { isReadableDocument, storedDocumentJson } from "../schema/stored-document";
import { documentSaveOperations } from "../tasks/linking";
import type { EditorSession } from "./session";

type Options = {
  adoptRecord: (noteId: string, record: DocumentRecord) => void;
  onFailures: (noteIds: ReadonlySet<string>) => void;
};

export type NoteSaving = ReturnType<typeof createNoteSaving>;

export function reportBackgroundSaveFailure(error: unknown): void {
  console.error("save rejected", error);
}

export function createNoteSaving(session: EditorSession, { adoptRecord, onFailures }: Options) {
  const { store } = session;
  const deferredSaves = new Map<string, () => void>();
  const sequencer = new SaveSequencer((failures) => {
    onFailures(new Set(failures.map(({ noteId }) => noteId)));
  });
  let saveTimer: number | null = null;

  async function persistOnce(noteId: string): Promise<number | null> {
    const cached = session.cache.get(noteId);
    const record = store.getState().documents.get(noteId);
    if (!cached || !record) return null;
    const document = cached.bounded?.fullDocument() ?? cached.state.doc;
    if (!isReadableDocument(record.documentJson)) {
      if (session.dirtyNoteIds.delete(noteId)) {
        keepUnsavedDraft(store, noteId, serializeProductMarkdown(document));
      }
      return null;
    }
    const at = Date.now();
    const documentJson = storedDocumentJson(document);
    session.preparedDocuments.stage(noteId, documentJson, document);
    cached.seenJson = documentJson;
    const source = {
      documentJson,
      markdown: serializeProductMarkdown(document),
      wordCount: countWords(document),
      expectedRevision: record.revision,
    };
    const operations: WorkspaceOperation[] = documentSaveOperations(
      document,
      noteId,
      source,
      store.getState().tasks,
      at,
    );
    const title = deriveTitle(document);
    if (title !== cached.derivedTitle) {
      cached.derivedTitle = title;
      operations.push({ type: "rename_node", id: noteId, title, at });
    }
    try {
      await commitOperations(store, operations);
    } catch (error) {
      throw new SaveAttemptError(error, record.revision);
    }
    const entry = session.cache.get(noteId);
    const saved = store.getState().documents.get(noteId);
    if (entry && saved) {
      entry.revision = saved.revision;
      entry.baseDoc = document;
      const current = entry.bounded?.fullDocument() ?? entry.state.doc;
      if (saved.documentJson === documentJson && current.eq(document)) {
        session.dirtyNoteIds.delete(noteId);
      }
    }
    session.pruneWorkingSet();
    return record.revision;
  }

  function persistCurrentDocument(noteId: string): Promise<void> {
    let lastRevision: number | null = null;
    return saveWithConflictRetry({
      attempt: async () => {
        try {
          lastRevision = await persistOnce(noteId);
        } catch (error) {
          if (error instanceof SaveAttemptError) {
            lastRevision = error.expectedRevision;
            throw error.cause;
          }
          throw error;
        }
      },
      adoptFresh: () => {
        const fresh = store.getState().documents.get(noteId);
        if (!fresh || fresh.revision === lastRevision) return false;
        adoptRecord(noteId, fresh);
        return true;
      },
      isConflict: isRevisionConflict,
      retries: SAVE_CONFLICT_RETRIES,
    });
  }

  function saveNow(noteId: string): Promise<void> {
    return sequencer.enqueue(noteId, () => persistCurrentDocument(noteId));
  }

  function cancelTimer(): boolean {
    if (saveTimer === null) return false;
    window.clearTimeout(saveTimer);
    saveTimer = null;
    return true;
  }

  /** `:w` from Vim mode: the pending save without its debounce. */
  function writeNow(): void {
    const noteId = session.activeNoteId;
    if (!noteId) return;
    cancelTimer();
    void saveNow(noteId).catch(reportBackgroundSaveFailure);
  }

  function retry(noteIds: Iterable<string>): void {
    void Promise.all([...noteIds].map((noteId) => saveNow(noteId))).catch(
      reportBackgroundSaveFailure,
    );
  }

  /**
   * A note switch moves the pending save of the note being left past the next
   * paint, so serializing it does not land in the navigation task. The entry
   * stays dirty, which keeps it out of eviction until the save settles.
   */
  function deferPendingSave(): void {
    const noteId = session.activeNoteId;
    if (!cancelTimer()) return;
    if (!noteId || deferredSaves.has(noteId)) return;
    const cancel = afterNextPaint(() => {
      deferredSaves.delete(noteId);
      void saveNow(noteId).catch(reportBackgroundSaveFailure);
    });
    deferredSaves.set(noteId, cancel);
  }

  async function flushPendingSave(): Promise<void> {
    const deferred = [...deferredSaves];
    deferredSaves.clear();
    const flushed = deferred.map(([noteId, cancel]) => {
      cancel();
      return saveNow(noteId).catch(() => undefined);
    });
    if (cancelTimer() && session.activeNoteId) {
      await saveNow(session.activeNoteId).catch(() => undefined);
    }
    await Promise.all(flushed);
    await sequencer.flush();
  }

  function schedulePendingSave(): void {
    if (session.activeNoteId) session.dirtyNoteIds.add(session.activeNoteId);
    cancelTimer();
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      if (session.activeNoteId) {
        void saveNow(session.activeNoteId).catch(reportBackgroundSaveFailure);
      }
    }, SAVE_DEBOUNCE_MS);
  }

  /** Forgets pending and failed saves for notes that no longer exist. */
  function discardRemoved(available: { has: (noteId: string) => boolean }): void {
    const tracked = new Set([
      ...session.dirtyNoteIds,
      ...sequencer.currentFailures().map(({ noteId }) => noteId),
    ]);
    for (const noteId of tracked) {
      if (available.has(noteId)) continue;
      session.dirtyNoteIds.delete(noteId);
      deferredSaves.get(noteId)?.();
      deferredSaves.delete(noteId);
      sequencer.discard(noteId);
      if (session.activeNoteId === noteId) cancelTimer();
    }
    session.pruneWorkingSet();
  }

  return {
    saveNow,
    writeNow,
    retry,
    deferPendingSave,
    flushPendingSave,
    schedulePendingSave,
    discardRemoved,
  };
}
