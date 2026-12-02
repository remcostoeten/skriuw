import type {
  BridgePort,
  SyncRecoveryView,
  WorkspaceSyncStatus,
} from "@skriuw/renderer-core/bridge/port";
import {
  WORKSPACE_PROTOCOL_VERSION,
  type CalendarRange,
  type NoteLockState,
  type SyncCapabilityView,
  type OperationAck,
  type WorkspaceDocument,
  type WorkspaceSnapshot,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  DEFAULT_SLOT,
  type NativeSyncEvent,
  type OpenedWorkspace,
  type SkriuwCore,
} from "../../modules/skriuw-core/src/core";
import { SkriuwCoreError } from "../../modules/skriuw-core/src/errors";
import type { MobileSyncPort } from "../features/sync/port";
import { refuseMissingNativeCommand } from "./refusals";

export type NativeBridgeOptions = {
  slot?: string;
};

/** What a sync cycle changed in canonical storage, as `RemoteChangeSet` reports it. */
export type RemoteWorkspaceChange = {
  noteIds: readonly string[];
  structureChanged: boolean;
  full: boolean;
  capabilityChanged?: boolean;
  calendarChanged?: boolean;
};

export type SyncEvent =
  | { kind: "status"; status: WorkspaceSyncStatus }
  | { kind: "workspaceChanged"; change: RemoteWorkspaceChange }
  | { kind: "sessionExpired" };

export type NativeBridge = BridgePort &
  MobileSyncPort & {
    /** Observer events from the native sync thread. Returns an unsubscribe. */
    subscribeSyncEvents: (listener: (event: SyncEvent) => void) => () => void;
    /**
     * Drains the native owner thread once any open and any command already in
     * flight has settled, so nothing is left open behind a resolved close and no
     * command is answered `closed` halfway through. The next command
     * reopens the slot, and one issued while the drain is in flight waits for it
     * instead of re-attaching to the workspace being closed.
     */
    close: () => Promise<void>;
  };

function ignoreOutcome(): void {
  return undefined;
}

function readChange(json: string): RemoteWorkspaceChange {
  let parsed: {
    noteIds?: unknown;
    structureChanged?: unknown;
    full?: unknown;
    capabilityChanged?: unknown;
    calendarChanged?: unknown;
  };
  try {
    parsed = JSON.parse(json) as typeof parsed;
  } catch {
    return { noteIds: [], structureChanged: true, full: true };
  }
  return {
    noteIds: Array.isArray(parsed.noteIds)
      ? parsed.noteIds.filter((id): id is string => typeof id === "string")
      : [],
    structureChanged: parsed.structureChanged === true,
    full: parsed.full === true,
    capabilityChanged: parsed.capabilityChanged === true,
    calendarChanged: parsed.calendarChanged === true,
  };
}

function readSyncEvent(event: NativeSyncEvent): SyncEvent | null {
  switch (event.kind) {
    case "status":
      try {
        return { kind: "status", status: JSON.parse(event.payload) as WorkspaceSyncStatus };
      } catch {
        return null;
      }
    case "workspaceChanged":
      return { kind: "workspaceChanged", change: readChange(event.payload) };
    case "sessionExpired":
      return { kind: "sessionExpired" };
    default:
      return null;
  }
}

function parsePayload<T>(json: string, command: string): T {
  try {
    return JSON.parse(json) as T;
  } catch (cause) {
    throw new SkriuwCoreError(
      { kind: "invalid-payload", message: `native core answered ${command} with malformed JSON` },
      { cause },
    );
  }
}

/**
 * The command surface over the `skriuw-core` native module. The slot is opened
 * and its protocol version checked once; a failed open is forgotten so the
 * startup failure flow can retry. `bootstrapWorkspace` reads native SQLite and
 * is for startup and for the rollback after a rejected batch only: navigation
 * runs on the hydrated store and never reaches this adapter.
 *
 * `skriuw-core` exposes bootstrap, operations, documents and the note lock.
 * The lock is answered inside Rust (ADR-0044): the secret is derived and the
 * content key held on the storage thread, so this adapter only forwards the
 * secret and parses state, documents and acks. Sync and per-account workspace
 * routing (ADR-0046) are answered by the core too; the network calls they make
 * go through the platform HTTP client in the native module. Search and media
 * refuse until the native module carries them; nothing here keeps a second
 * copy of durable state in TypeScript.
 * Sidebar expansion has no native home either, so it lasts for the process
 * only: a relaunch reads `null` and the tree falls back to its defaults.
 */
export function createNativeBridge(
  core: SkriuwCore,
  options: NativeBridgeOptions = {},
): NativeBridge {
  const slot = options.slot ?? DEFAULT_SLOT;
  let opening: Promise<OpenedWorkspace> | null = null;
  let closing: Promise<void> | null = null;
  let expandedFolderIds: string[] | null = null;
  const inFlight = new Set<Promise<unknown>>();

  async function openSlot(): Promise<OpenedWorkspace> {
    if (closing !== null) {
      await closing;
    }
    const version = await core.protocolVersion();
    if (version !== WORKSPACE_PROTOCOL_VERSION) {
      throw new SkriuwCoreError({
        kind: "unsupported-protocol",
        message: `The native core uses workspace protocol ${version}, and this build expects ${WORKSPACE_PROTOCOL_VERSION}. Update Skriuw.`,
        version,
      });
    }
    return core.open(slot);
  }

  function ensureOpen(): Promise<OpenedWorkspace> {
    if (opening === null) {
      const attempt = openSlot();
      opening = attempt;
      attempt.catch(() => {
        if (opening === attempt) {
          opening = null;
        }
      });
    }
    return opening;
  }

  async function whenOpen<T>(command: () => Promise<T>): Promise<T> {
    await ensureOpen();
    const running = command();
    inFlight.add(running);
    try {
      return await running;
    } finally {
      inFlight.delete(running);
    }
  }

  async function loadDocument(noteId: string): Promise<WorkspaceDocument | null> {
    try {
      return parsePayload<WorkspaceDocument>(await core.loadDocument(noteId), "loadDocument");
    } catch (error) {
      if (error instanceof SkriuwCoreError && error.kind === "not-found") {
        return null;
      }
      throw error;
    }
  }

  function lockState(json: string): NoteLockState {
    return parsePayload<NoteLockState>(json, "the note lock");
  }

  function syncStatus(json: string): WorkspaceSyncStatus {
    return parsePayload<WorkspaceSyncStatus>(json, "sync status");
  }

  function recoveryView(json: string): SyncRecoveryView {
    return parsePayload<SyncRecoveryView>(json, "the sync recovery view");
  }

  return {
    bootstrapWorkspace: () =>
      whenOpen(async () => parsePayload<WorkspaceSnapshot>(await core.bootstrap(), "bootstrap")),

    readCalendarRange: (from, to, zone) =>
      whenOpen(async () =>
        parsePayload<CalendarRange>(await core.readCalendarRange(from, to, zone), "calendar range"),
      ),

    readCalendarEvent: () => Promise.resolve(null),

    readWorkspaceDelta: (ids) =>
      whenOpen(async () => {
        const loaded = await Promise.all(ids.map((id) => loadDocument(id)));
        return { documents: loaded.filter((document) => document !== null), nodes: [] };
      }),

    applyWorkspaceOperations: (operations) =>
      whenOpen(async () => {
        const ack = parsePayload<OperationAck>(
          await core.submitOperations(JSON.stringify(operations)),
          "submitOperations",
        );
        core.noteLocalCommit().catch(ignoreOutcome);
        return ack;
      }),

    loadSidebarExpansion: async () => (expandedFolderIds === null ? null : [...expandedFolderIds]),

    saveSidebarExpansion: async (folderIds) => {
      expandedFolderIds = [...folderIds];
    },

    searchWorkspace: async () => refuseMissingNativeCommand("Search"),
    searchIndexStatus: async () => refuseMissingNativeCommand("The search index"),
    rebuildSearchIndex: async () => refuseMissingNativeCommand("Rebuilding the search index"),

    noteLockState: () => whenOpen(async () => lockState(await core.noteLockState())),

    configureNoteLock: (input) => whenOpen(() => core.configureNoteLock(input)),

    unlockNoteLock: (secret) => whenOpen(async () => lockState(await core.unlockNoteLock(secret))),

    recoverNoteLock: (recoveryCode, input) =>
      whenOpen(async () => lockState(await core.recoverNoteLock(recoveryCode, input))),

    changeNoteLockSecret: (input) =>
      whenOpen(async () => lockState(await core.changeNoteLockSecret(input))),

    relockNoteLock: () => whenOpen(async () => lockState(await core.relockNoteLock())),

    removeNoteLock: () =>
      whenOpen(async () =>
        parsePayload<OperationAck>(await core.removeNoteLock(), "removeNoteLock"),
      ),

    readLockedDocuments: (noteIds = null) =>
      whenOpen(async () =>
        parsePayload<WorkspaceDocument[]>(
          await core.readLockedDocuments(noteIds === null ? null : [...noteIds]),
          "readLockedDocuments",
        ),
      ),

    storeNoteImage: async () => refuseMissingNativeCommand("Storing media"),
    readNoteImageBlob: async () => refuseMissingNativeCommand("Reading stored media"),

    workspaceSyncStatus: () => whenOpen(async () => syncStatus(await core.syncStatus())),

    connectWorkspaceSync: (token, baseUrl) =>
      whenOpen(async () => syncStatus(await core.connectSync(token, baseUrl))),

    pauseWorkspaceSync: () => whenOpen(async () => syncStatus(await core.pauseSync())),

    retryWorkspaceSync: () => whenOpen(async () => syncStatus(await core.catchUpSync())),

    refreshWorkspaceSync: () => whenOpen(async () => syncStatus(await core.catchUpSync())),

    catchUpWorkspaceSync: () => whenOpen(async () => syncStatus(await core.catchUpSync())),

    backgroundRefreshWorkspaceSync: () =>
      whenOpen(async () => syncStatus(await core.backgroundRefreshSync())),

    setWorkspaceSyncOnline: (online) => whenOpen(() => core.setSyncOnline(online)),

    setWorkspaceSyncVisibility: (visible) => whenOpen(() => core.setSyncForeground(visible)),

    setWakeChannelConnected: (connected) => whenOpen(() => core.setWakeChannelConnected(connected)),

    notifyRemoteChange: () => whenOpen(() => core.notifyRemoteChange()),

    workspaceWakeChannelUrl: () => whenOpen(() => core.wakeChannelUrl()),

    listBlockedSyncOperations: () =>
      whenOpen(async () => recoveryView(await core.syncRecoveryView())),

    readSyncCapability: () =>
      whenOpen(async () =>
        parsePayload<SyncCapabilityView>(await core.syncCapabilityView(), "the sync capability"),
      ),

    acceptOlderDevicePause: () =>
      whenOpen(async () =>
        parsePayload<SyncCapabilityView>(
          await core.acceptOlderDevicePause(Date.now()),
          "the sync capability",
        ),
      ),

    retryBlockedSyncOperation: (blockedId) =>
      whenOpen(async () => recoveryView(await core.retryBlockedSyncOperation(blockedId))),

    discardBlockedSyncOperation: (blockedId) =>
      whenOpen(async () => recoveryView(await core.discardBlockedSyncOperation(blockedId))),

    adoptWorkspaceSlot: (workspaceId) =>
      whenOpen(async () => (await core.adoptWorkspaceSlot(workspaceId)).adoption),

    activeWorkspaceSlot: () => whenOpen(() => core.activeWorkspaceSlot()),

    subscribeSyncEvents: (listener) =>
      core.subscribeSync((event) => {
        const parsed = readSyncEvent(event);
        if (parsed !== null) {
          listener(parsed);
        }
      }),

    close: () => {
      const pendingOpen = opening;
      const previousClose = closing;
      opening = null;
      async function drain(): Promise<void> {
        await previousClose;
        if (pendingOpen !== null) {
          await pendingOpen.then(ignoreOutcome, ignoreOutcome);
        }
        await Promise.allSettled(inFlight);
        await core.shutdown();
      }
      function release(): void {
        if (closing === released) {
          closing = null;
        }
      }
      const shutdown = drain();
      const released = shutdown.then(release, release);
      closing = released;
      return shutdown;
    },
  };
}
