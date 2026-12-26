import type { WorkspaceDocument } from "../contracts/workspace";
import { extractReferences } from "../references/extract";
import { updateNoteReferences } from "../references/projection";
import { calendarReferencesAfter, referenceState } from "./derived-state";
import { reconcileLinkedTasks } from "./linked-tasks";
import type { DocumentRecord, NoteMetadata, RendererState } from "./types";

export function hasLosslessMarkdown(documentJson: unknown): boolean {
  if (typeof documentJson !== "object" || documentJson === null) return false;
  const content = (documentJson as { content?: unknown }).content;
  return (
    Array.isArray(content) &&
    content.some(
      (node) =>
        typeof node === "object" &&
        node !== null &&
        (node as { type?: unknown }).type === "raw_markdown",
    )
  );
}

/**
 * Chooses between the renderer's record and a freshly read one so a remote
 * reconcile never rewinds a document and never hands unchanged notes a new
 * identity. Null means the fresh record should be adopted.
 */
export function retainedDocument(
  current: DocumentRecord | undefined,
  fresh: WorkspaceDocument,
): DocumentRecord | null {
  if (!current) return null;
  if (current.revision > fresh.revision) return current;
  if (current.revision === fresh.revision && current.markdown === fresh.markdown) return current;
  return null;
}

export function documentFromRecord(fresh: WorkspaceDocument): DocumentRecord {
  return { ...fresh, hasLosslessMarkdown: hasLosslessMarkdown(fresh.documentJson) };
}

type SavedDocument = {
  noteId: string;
  documentJson: unknown;
  markdown: string;
  wordCount: number;
};

/**
 * Projects a document write onto the renderer state. Task operations carry the
 * rewritten source document alongside their record, so the same projection has
 * to run for them: without it the record advances, the acknowledgement bumps
 * the stored revision, and the untouched local document silently reverts the
 * change on the note's next save.
 */
/**
 * Mirrors the backend's `touch_note` for property edits, so a note's updated
 * time moves when its properties change instead of only after a restart.
 */
export function touchedNote(
  current: RendererState,
  noteId: string,
  at: number,
): Pick<RendererState, "sourceNodes" | "metadata"> {
  const sourceNode = current.sourceNodes.get(noteId);
  const noteMetadata = current.metadata.get(noteId);
  let sourceNodes = current.sourceNodes;
  let metadata = current.metadata;
  if (sourceNode && sourceNode.updatedAt !== at) {
    const patched = new Map(current.sourceNodes);
    patched.set(noteId, { ...sourceNode, updatedAt: at });
    sourceNodes = patched;
  }
  if (noteMetadata && noteMetadata.updatedAt !== at) {
    const patched = new Map(current.metadata);
    patched.set(noteId, { ...noteMetadata, updatedAt: at });
    metadata = patched;
  }
  return { sourceNodes, metadata };
}

export function withSavedDocument(
  current: RendererState,
  saved: SavedDocument | null,
  at: number,
): RendererState {
  if (!saved) {
    return current;
  }
  const existing = current.documents.get(saved.noteId);
  if (!existing) {
    return current;
  }
  const contentChanged =
    existing.documentJson !== saved.documentJson ||
    existing.markdown !== saved.markdown ||
    existing.wordCount !== saved.wordCount;
  let documents = current.documents;
  if (contentChanged) {
    const nextDocuments = new Map(current.documents);
    nextDocuments.set(saved.noteId, {
      ...existing,
      documentJson: saved.documentJson,
      markdown: saved.markdown,
      wordCount: saved.wordCount,
      hasLosslessMarkdown: hasLosslessMarkdown(saved.documentJson),
    });
    documents = nextDocuments;
  }
  const sourceNode = current.sourceNodes.get(saved.noteId);
  let sourceNodes = current.sourceNodes;
  if (sourceNode && sourceNode.updatedAt !== at) {
    const nextSourceNodes = new Map(current.sourceNodes);
    nextSourceNodes.set(saved.noteId, { ...sourceNode, updatedAt: at });
    sourceNodes = nextSourceNodes;
  }
  const projection =
    existing.documentJson === saved.documentJson
      ? {}
      : {
          ...updateNoteReferences(
            referenceState(current),
            saved.noteId,
            extractReferences(saved.documentJson),
          ),
          ...calendarReferencesAfter(current, saved.noteId, saved.documentJson),
        };
  // Saves cannot change tree structure (ordering is rank/parentId/deletedAt),
  // so skip derive: rebuilding the index would hand every unchanged record a
  // new identity and re-render the shell on the typing path.
  const noteMetadata = current.metadata.get(saved.noteId);
  let metadata: ReadonlyMap<string, NoteMetadata> = current.metadata;
  if (
    noteMetadata &&
    (noteMetadata.wordCount !== saved.wordCount || noteMetadata.updatedAt !== at)
  ) {
    const patched = new Map(current.metadata);
    patched.set(saved.noteId, {
      ...noteMetadata,
      wordCount: saved.wordCount,
      updatedAt: at,
    });
    metadata = patched;
  }
  const tasks = reconcileLinkedTasks(current.tasks, saved.noteId, saved.documentJson, at);
  if (
    !contentChanged &&
    sourceNodes === current.sourceNodes &&
    metadata === current.metadata &&
    tasks === current.tasks
  ) {
    return current;
  }
  return { ...current, sourceNodes, documents, metadata, tasks, ...projection };
}
