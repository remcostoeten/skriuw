import {
  applyWorkspaceOperations,
  bootstrapWorkspace,
  readWorkspaceDelta,
} from "@/platform/runtime/commands";
import { envelope } from "@skriuw/renderer-core/contracts/workspace";
import type {
  OperationAck,
  TaskSourceDocument,
  WorkspaceDelta,
  WorkspaceOperation,
  WorkspaceOperationEnvelope,
  WorkspaceSnapshot,
} from "@skriuw/renderer-core/contracts/workspace";
import { commitGate } from "@skriuw/renderer-core/store/commit-gate";
import type { CommitGate } from "@skriuw/renderer-core/store/commit-gate";
import {
  encodeStoredDocument,
  UnreadableDocumentError,
} from "@skriuw/renderer-core/store/stored-document";
import type { DocumentRecord, RendererStore } from "@skriuw/renderer-core/store/types";
import type { ReferenceOperation } from "@skriuw/renderer-core/references/types";

type CommitDependencies = {
  gate: CommitGate;
  apply: (operations: WorkspaceOperationEnvelope[]) => Promise<OperationAck>;
  bootstrap: () => Promise<WorkspaceSnapshot>;
  readDelta: (ids: readonly string[]) => Promise<WorkspaceDelta>;
  reportRejection: (action: string, error: unknown) => void;
  isReadable?: ReadableCheck;
};

export type Committer = {
  commitOperations: (store: RendererStore, operations: WorkspaceOperation[]) => Promise<void>;
  commitReferenceOperations: (
    store: RendererStore,
    operations: readonly ReferenceOperation[],
  ) => void;
};

export type ReadableCheck = (documentJson: DocumentRecord["documentJson"]) => boolean;

function replacedNoteId(operation: WorkspaceOperation): string | null {
  switch (operation.type) {
    case "save_document":
      return operation.noteId;
    case "promote_checklist_task":
    case "update_task":
    case "delete_task":
    case "detach_task":
      return operation.document?.noteId ?? null;
    default:
      return null;
  }
}

function assertReplaceable(
  store: RendererStore,
  operations: readonly WorkspaceOperation[],
  isReadable: ReadableCheck,
): void {
  for (const operation of operations) {
    const noteId = replacedNoteId(operation);
    const record = noteId === null ? undefined : store.getState().documents.get(noteId);
    if (record && !isReadable(record.documentJson)) throw new UnreadableDocumentError();
  }
}

function storedSource(document: TaskSourceDocument): TaskSourceDocument {
  const documentJson = encodeStoredDocument(document.documentJson);
  return documentJson === document.documentJson ? document : { ...document, documentJson };
}

function inStoredForm(operation: WorkspaceOperation): WorkspaceOperation {
  if (operation.type === "create_note" || operation.type === "save_document") {
    const documentJson = encodeStoredDocument(operation.documentJson);
    return documentJson === operation.documentJson ? operation : { ...operation, documentJson };
  }
  if (operation.type === "promote_checklist_task") {
    const document = storedSource(operation.document);
    return document === operation.document ? operation : { ...operation, document };
  }
  if (
    (operation.type === "update_task" ||
      operation.type === "delete_task" ||
      operation.type === "detach_task") &&
    operation.document
  ) {
    const document = storedSource(operation.document);
    return document === operation.document ? operation : { ...operation, document };
  }
  return operation;
}

/**
 * @name createCommitter
 * @description Builds the renderer's commit path over an injected gate and
 * backend: operations apply optimistically, commit through the gate, and on
 * rejection the store is refreshed from canonical storage before the error
 * surfaces. A refresh read that overlaps a newer optimistic commit is
 * discarded and repeated after that commit lands, so it never clobbers it.
 * Every commit that would replace a note this build cannot read is rejected
 * before anything applies.
 *
 * @example
 * const committer = createCommitter({
 *   gate: createCommitGate(),
 *   apply: applyWorkspaceOperations,
 *   bootstrap: bootstrapWorkspace,
 *   readDelta: readWorkspaceDelta,
 *   reportRejection: (action, error) => console.error(action, error),
 * });
 * await committer.commitOperations(store, operations);
 */
export function createCommitter(dependencies: CommitDependencies): Committer {
  const { gate, apply, bootstrap, readDelta, reportRejection } = dependencies;

  async function refreshAfterRejection(read: () => Promise<() => void>): Promise<void> {
    try {
      let current = false;
      while (!current) {
        current = await gate.holdForReconcile(async () => {
          const sequenceBefore = gate.commitSequence();
          const adopt = await read();
          if (gate.commitSequence() !== sequenceBefore) return false;
          adopt();
          return true;
        });
      }
    } catch (refreshError) {
      reportRejection("rejection refresh", refreshError);
    }
  }

  function commitReferenceOperations(
    store: RendererStore,
    operations: readonly ReferenceOperation[],
  ): void {
    if (!store.applyReferenceOperations(operations)) {
      return;
    }
    gate.noteLocalCommit();
    void gate
      .enterCommit(() => apply(operations.map((operation) => envelope(operation))))
      .catch(async (error) => {
        await refreshAfterRejection(async () => {
          const snapshot = await bootstrap();
          return () => store.replaceFromSnapshot(snapshot);
        });
        throw error;
      })
      .catch((error) => reportRejection("reference update", error));
  }

  async function commitOperations(
    store: RendererStore,
    requested: WorkspaceOperation[],
  ): Promise<void> {
    assertReplaceable(store, requested, dependencies.isReadable ?? (() => true));
    const operations = requested.map(inStoredForm);
    store.applyOperations(operations);
    gate.noteLocalCommit();
    try {
      const ack = await gate.enterCommit(() => apply(operations.map(envelope)));
      store.applyAck(ack);
    } catch (error) {
      await refreshAfterRejection(async () => {
        const savedNoteIds = saveOnlyNoteIds(operations);
        if (savedNoteIds && isRevisionConflict(error)) {
          const fresh = await readDelta(savedNoteIds);
          return () => store.applyRemoteDocuments(fresh);
        }
        const snapshot = await bootstrap();
        return () => store.replaceFromSnapshot(snapshot);
      });
      throw error;
    }
  }

  return { commitOperations, commitReferenceOperations };
}

let readableCheck: ReadableCheck = () => true;

/**
 * @name rejectUnreadableCommits
 * @description Installs the check behind the read-only guard. The app registers
 * it at startup because only the editor knows the schema.
 *
 * @example
 * rejectUnreadableCommits(isReadableDocument);
 */
export function rejectUnreadableCommits(check: ReadableCheck): void {
  readableCheck = check;
}

const committer = createCommitter({
  isReadable: (documentJson) => readableCheck(documentJson),
  gate: commitGate,
  apply: applyWorkspaceOperations,
  bootstrap: bootstrapWorkspace,
  readDelta: readWorkspaceDelta,
  reportRejection: (action, error) => console.error(`${action} rejected`, error),
});

export function commitReferenceOperations(
  store: RendererStore,
  operations: readonly ReferenceOperation[],
): void {
  committer.commitReferenceOperations(store, operations);
}

/**
 * Applies operations optimistically, submits them to the backend, and
 * reconciles ranks and revisions from the acknowledgement. On rejection the
 * store is refreshed from canonical storage under the commit gate, reading
 * only the saved notes for a save-only revision conflict, and the original
 * error is rethrown so the renderer never drifts from durable state.
 */
export function commitOperations(
  store: RendererStore,
  operations: WorkspaceOperation[],
): Promise<void> {
  return committer.commitOperations(store, operations);
}

/**
 * Matches the backend's `StorageError::RevisionConflict` message, the only
 * form in which the conflict crosses the string-typed IPC error channel.
 */
export function isRevisionConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : error;
  return typeof message === "string" && message.includes("revision conflict");
}

function saveOnlyNoteIds(operations: readonly WorkspaceOperation[]): string[] | null {
  const noteIds: string[] = [];
  for (const operation of operations) {
    if (operation.type !== "save_document") return null;
    if (!noteIds.includes(operation.noteId)) noteIds.push(operation.noteId);
  }
  return noteIds.length > 0 ? noteIds : null;
}
