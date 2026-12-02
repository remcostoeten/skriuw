import { createMemoryBridge } from "@skriuw/renderer-core/bridge/memory-adapter";
import type { NoteLockSecretInput } from "@skriuw/renderer-core/bridge/port";
import {
  WORKSPACE_PROTOCOL_VERSION,
  type NoteLockKind,
  type WorkspaceOperationEnvelope,
  type WorkspaceSnapshot,
} from "@skriuw/renderer-core/contracts/workspace";
import type {
  NativeSyncEvent,
  NoteLockSecretArguments,
  SkriuwCore,
} from "../../modules/skriuw-core/src/core";
import { SkriuwCoreError, type SkriuwCoreErrorKind } from "../../modules/skriuw-core/src/errors";

export type FakeCoreCall =
  | "protocolVersion"
  | "open"
  | "bootstrap"
  | "submitOperations"
  | "loadDocument"
  | "saveDocument"
  | "noteLockState"
  | "configureNoteLock"
  | "unlockNoteLock"
  | "recoverNoteLock"
  | "changeNoteLockSecret"
  | "relockNoteLock"
  | "readLockedDocuments"
  | "removeNoteLock"
  | "syncStatus"
  | "connectSync"
  | "pauseSync"
  | "catchUpSync"
  | "backgroundRefreshSync"
  | "setSyncForeground"
  | "setSyncOnline"
  | "setWakeChannelConnected"
  | "notifyRemoteChange"
  | "noteLocalCommit"
  | "wakeChannelUrl"
  | "syncRecoveryView"
  | "syncCapabilityView"
  | "acceptOlderDevicePause"
  | "retryBlockedSyncOperation"
  | "discardBlockedSyncOperation"
  | "adoptWorkspaceSlot"
  | "activeWorkspaceSlot"
  | "shutdown";

export type FakeCoreOptions = {
  snapshot?: WorkspaceSnapshot;
  protocolVersion?: number;
};

export type FakeSkriuwCore = SkriuwCore & {
  /** Every native call in order: the navigation trace asserts on this. */
  calls: FakeCoreCall[];
  /** The next `open` rejects with this kind, once. */
  failNextOpen: (kind: SkriuwCoreErrorKind, message: string) => void;
  /** The next `submitOperations` rejects with this kind, once, writing nothing. */
  failNextSubmit: (kind: SkriuwCoreErrorKind, message: string) => void;
  /** Delivers an observer event the way the native sync thread would. */
  emitSync: (event: NativeSyncEvent) => void;
};

function noteLockKind(kind: string): NoteLockKind {
  if (kind === "pin" || kind === "passphrase") {
    return kind;
  }
  throw new SkriuwCoreError({ kind: "invalid-payload", message: `unknown note lock kind ${kind}` });
}

function failureKind(message: string): SkriuwCoreErrorKind {
  if (message.startsWith("Revision conflict")) return "conflict";
  if (message.startsWith("Unsupported workspace protocol")) return "unsupported-protocol";
  if (message.includes("does not exist")) return "not-found";
  return "rejected";
}

/**
 * `skriuw-core` without a device: the JSON surface of the native module over
 * the in-memory bridge, with the native failure kinds. The durable state
 * outlives `shutdown`, so a test can close and reopen like an app relaunch.
 */
export function createFakeSkriuwCore(options: FakeCoreOptions = {}): FakeSkriuwCore {
  const durable = createMemoryBridge({ snapshot: options.snapshot });
  const calls: FakeCoreCall[] = [];
  let open = false;
  let pendingOpenFailure: SkriuwCoreError | null = null;
  let pendingSubmitFailure: SkriuwCoreError | null = null;
  const listeners = new Set<(event: NativeSyncEvent) => void>();

  function requireOpen(): void {
    if (!open) {
      throw new SkriuwCoreError({ kind: "closed", message: "no workspace is open" });
    }
  }

  async function native<T>(call: FakeCoreCall, run: () => Promise<T>): Promise<T> {
    calls.push(call);
    requireOpen();
    try {
      return await run();
    } catch (cause) {
      if (cause instanceof SkriuwCoreError) {
        throw cause;
      }
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new SkriuwCoreError({ kind: failureKind(message), message }, { cause });
    }
  }

  async function submit(operationsJson: string): Promise<string> {
    requireOpen();
    if (pendingSubmitFailure !== null) {
      const failure = pendingSubmitFailure;
      pendingSubmitFailure = null;
      throw failure;
    }
    const envelopes = JSON.parse(operationsJson) as WorkspaceOperationEnvelope[];
    try {
      return JSON.stringify(await durable.applyWorkspaceOperations(envelopes));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new SkriuwCoreError({ kind: failureKind(message), message }, { cause });
    }
  }

  function secretInput(secret: NoteLockSecretArguments): NoteLockSecretInput {
    return { kind: noteLockKind(secret.kind), secret: secret.secret, hint: secret.hint };
  }

  return {
    calls,

    failNextOpen(kind, message) {
      pendingOpenFailure = new SkriuwCoreError({ kind, message });
    },

    failNextSubmit(kind, message) {
      pendingSubmitFailure = new SkriuwCoreError({ kind, message });
    },

    async protocolVersion() {
      calls.push("protocolVersion");
      return options.protocolVersion ?? WORKSPACE_PROTOCOL_VERSION;
    },

    async open(slot = "default") {
      calls.push("open");
      if (pendingOpenFailure !== null) {
        const failure = pendingOpenFailure;
        pendingOpenFailure = null;
        throw failure;
      }
      open = true;
      return { slot, databasePath: `memory://${slot}/workspace.sqlite` };
    },

    async bootstrap() {
      calls.push("bootstrap");
      requireOpen();
      return JSON.stringify(await durable.bootstrapWorkspace());
    },

    submitOperations(operationsJson) {
      calls.push("submitOperations");
      return submit(operationsJson);
    },

    async readCalendarRange(from, to, zone) {
      requireOpen();
      return JSON.stringify(await durable.readCalendarRange(from, to, zone));
    },

    async loadDocument(noteId) {
      calls.push("loadDocument");
      requireOpen();
      const document = (await durable.readWorkspaceDelta([noteId])).documents[0];
      if (!document) {
        throw new SkriuwCoreError({
          kind: "not-found",
          message: `no document ${noteId}`,
          id: noteId,
        });
      }
      return JSON.stringify(document);
    },

    saveDocument(request) {
      calls.push("saveDocument");
      return submit(
        JSON.stringify([
          {
            protocolVersion: WORKSPACE_PROTOCOL_VERSION,
            operation: {
              type: "save_document",
              noteId: request.noteId,
              documentJson: JSON.parse(request.documentJson),
              markdown: request.markdown,
              wordCount: request.markdown.split(/\s+/).filter(Boolean).length,
              expectedRevision: request.expectedRevision,
              at: request.at,
            },
          } satisfies WorkspaceOperationEnvelope,
        ]),
      );
    },

    noteLockState() {
      return native("noteLockState", async () => JSON.stringify(await durable.noteLockState()));
    },

    configureNoteLock(secret) {
      return native("configureNoteLock", () => durable.configureNoteLock(secretInput(secret)));
    },

    unlockNoteLock(secret) {
      return native("unlockNoteLock", async () =>
        JSON.stringify(await durable.unlockNoteLock(secret)),
      );
    },

    recoverNoteLock(recoveryCode, replacement) {
      return native("recoverNoteLock", async () =>
        JSON.stringify(await durable.recoverNoteLock(recoveryCode, secretInput(replacement))),
      );
    },

    changeNoteLockSecret(replacement) {
      return native("changeNoteLockSecret", async () =>
        JSON.stringify(await durable.changeNoteLockSecret(secretInput(replacement))),
      );
    },

    relockNoteLock() {
      return native("relockNoteLock", async () => JSON.stringify(await durable.relockNoteLock()));
    },

    readLockedDocuments(noteIds) {
      return native("readLockedDocuments", async () =>
        JSON.stringify(await durable.readLockedDocuments(noteIds)),
      );
    },

    removeNoteLock() {
      return native("removeNoteLock", async () => JSON.stringify(await durable.removeNoteLock()));
    },

    syncStatus() {
      return native("syncStatus", async () => JSON.stringify(await durable.workspaceSyncStatus()));
    },

    connectSync(token, baseUrl) {
      return native("connectSync", async () =>
        JSON.stringify(await durable.connectWorkspaceSync(token, baseUrl)),
      );
    },

    pauseSync() {
      return native("pauseSync", async () => JSON.stringify(await durable.pauseWorkspaceSync()));
    },

    catchUpSync() {
      return native("catchUpSync", async () =>
        JSON.stringify(await durable.refreshWorkspaceSync()),
      );
    },

    backgroundRefreshSync() {
      return native("backgroundRefreshSync", async () =>
        JSON.stringify(await durable.refreshWorkspaceSync()),
      );
    },

    async setSyncForeground(foreground) {
      await native("setSyncForeground", async () => {
        await durable.setWorkspaceSyncVisibility(foreground, foreground);
      });
    },

    async setSyncOnline(online) {
      await native("setSyncOnline", async () => {
        await durable.setWorkspaceSyncOnline(online);
      });
    },

    async setWakeChannelConnected() {
      await native("setWakeChannelConnected", async () => undefined);
    },

    async notifyRemoteChange() {
      await native("notifyRemoteChange", async () => undefined);
    },

    async noteLocalCommit() {
      await native("noteLocalCommit", async () => undefined);
    },

    async wakeChannelUrl() {
      const status = await native("wakeChannelUrl", async () =>
        JSON.stringify(await durable.workspaceSyncStatus()),
      );
      return status.includes('"localOnly"') ? null : "wss://sync.invalid/events";
    },

    syncRecoveryView() {
      return native("syncRecoveryView", async () =>
        JSON.stringify(await durable.listBlockedSyncOperations()),
      );
    },

    syncCapabilityView() {
      return native("syncCapabilityView", async () =>
        JSON.stringify(await durable.readSyncCapability()),
      );
    },

    acceptOlderDevicePause() {
      return native("acceptOlderDevicePause", async () =>
        JSON.stringify(await durable.acceptOlderDevicePause()),
      );
    },

    retryBlockedSyncOperation(blockedId) {
      return native("retryBlockedSyncOperation", async () =>
        JSON.stringify(await durable.retryBlockedSyncOperation(blockedId)),
      );
    },

    discardBlockedSyncOperation(blockedId) {
      return native("discardBlockedSyncOperation", async () =>
        JSON.stringify(await durable.discardBlockedSyncOperation(blockedId)),
      );
    },

    async adoptWorkspaceSlot(workspaceId) {
      const adoption = await native("adoptWorkspaceSlot", () =>
        durable.adoptWorkspaceSlot(workspaceId),
      );
      return { adoption, reopenRequired: adoption === "switched" };
    },

    async activeWorkspaceSlot() {
      const slot = await native("activeWorkspaceSlot", async () =>
        JSON.stringify(await durable.activeWorkspaceSlot()),
      );
      return JSON.parse(slot) as string | null;
    },

    subscribeSync(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    emitSync(event) {
      for (const listener of listeners) listener(event);
    },

    async shutdown() {
      calls.push("shutdown");
      open = false;
    },
  };
}
