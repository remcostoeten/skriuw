export { Channel, Resource } from "../node_modules/@tauri-apps/api/core.js";
import type {
  CalendarEvent,
  CalendarRange,
  CalendarRecord,
  EventOccurrence,
  WorkspaceOperationEnvelope,
  WorkspaceSnapshot,
} from "@skriuw/renderer-core/contracts/workspace";

type InvokeArguments = {
  operations?: WorkspaceOperationEnvelope[];
  query?: string;
  noteId?: string;
  versionId?: string;
  archivePath?: string;
  artifactFileName?: string;
  force?: boolean;
  sourcePath?: string;
  rootPath?: string;
  title?: string;
  fileName?: string;
  contents?: string;
  from?: string;
  to?: string;
  zone?: string;
};

const calls: { command: string; arguments: InvokeArguments }[] = [];
const nextFailures = new Map<string, string>();
let snapshot: WorkspaceSnapshot | null = null;
let backupCreated = false;
const calendars: CalendarRecord[] = [];
const events: CalendarEvent[] = [];

function recordCalendarOperations(operations: readonly WorkspaceOperationEnvelope[]): void {
  for (const { operation } of operations) {
    if (operation.type === "create_calendar") {
      calendars.push({
        ...operation.calendar,
        kind: "local",
        access: "owner",
        connectionId: null,
        remoteCalendarId: null,
      });
    } else if (operation.type === "create_calendar_event") {
      events.push(operation.event);
    }
  }
}

function wallMs(time: EventOccurrence["start"]): number {
  return Date.parse(time.kind === "date" ? `${time.date}T00:00:00` : time.local);
}

function calendarRange(from: string, to: string, zone: string): CalendarRange {
  const start = Date.parse(`${from}T00:00:00`);
  const end = Date.parse(`${to}T00:00:00`);
  const occurrences = events
    .filter((event) => event.time.rrule === null && event.seriesId === null)
    .map((event): EventOccurrence => ({
      key: event.id,
      eventId: event.id,
      seriesId: null,
      calendarId: event.calendarId,
      originalStart: null,
      start: event.time.start,
      end: event.time.end,
      startUtc: wallMs(event.time.start),
      endUtc: wallMs(event.time.end),
      title: event.details.title,
      location: event.details.location,
      description: event.details.description,
      status: event.status.status,
      recurring: false,
      editable: true,
      noteId: null,
      taskId: null,
      reminders: event.details.reminders,
    }))
    .filter((occurrence) => occurrence.startUtc < end && occurrence.endUtc > start);
  return { from, to, zone, calendars: [...calendars], occurrences, problems: [] };
}

export function configureBridge(nextSnapshot: WorkspaceSnapshot): void {
  snapshot = structuredClone(nextSnapshot);
  calls.length = 0;
  nextFailures.clear();
  backupCreated = false;
  calendars.length = 0;
  events.length = 0;
}

export function addPluginListener(): Promise<{ unregister: () => Promise<void> }> {
  return Promise.resolve({ unregister: () => Promise.resolve() });
}

export function convertFileSrc(filePath: string, protocol = "asset"): string {
  return `${protocol}://localhost/${encodeURIComponent(filePath)}`;
}

export function failNextBridgeCall(command: string, message: string): void {
  nextFailures.set(command, message);
}

export function readBridgeCalls(): { command: string; arguments: InvokeArguments }[] {
  return structuredClone(calls);
}

function currentSnapshot(): WorkspaceSnapshot {
  if (!snapshot) {
    throw new Error("workflow bridge is not configured");
  }
  return structuredClone(snapshot);
}

export function invoke<T>(command: string, arguments_: InvokeArguments = {}): Promise<T> {
  calls.push({ command, arguments: structuredClone(arguments_) });
  const failure = nextFailures.get(command);
  if (failure) {
    nextFailures.delete(command);
    return Promise.reject(new Error(failure));
  }
  if (command === "load_auth_token" || command === "active_workspace_slot") {
    return Promise.resolve(null as T);
  }
  if (command === "plugin:event|listen" || command === "plugin:event|unlisten") {
    return Promise.resolve(0 as T);
  }
  if (command === "apply_workspace_operations") {
    const operations = arguments_.operations ?? [];
    recordCalendarOperations(operations);
    return Promise.resolve({
      applied: operations.length,
      revisions: [],
      rankChanges: [],
    } as T);
  }
  if (command === "save_text_file") {
    return Promise.resolve(`/tmp/skriuw-e2e/${arguments_.fileName ?? ""}` as T);
  }
  if (command === "pick_import_file") {
    return Promise.resolve("/tmp/skriuw-provider-export" as T);
  }
  if (command === "pick_import_files") {
    return Promise.resolve(["/tmp/skriuw-provider-export"] as T);
  }
  if (command === "prepare_import_source" || command === "prepare_import_sources") {
    return Promise.resolve({
      rootPath: "/tmp/skriuw-provider-export",
      temporary: false,
      tree: {
        directories: ["Imported"],
        files: [
          {
            relativePath: "Imported/Provider note.md",
            content:
              "---\nstatus: shipped\ntags: [migration]\n---\n# Provider note\n\nImported end to end.",
          },
        ],
        assets: [],
        unsupported: [],
        skipped: 0,
      },
    } as T);
  }
  if (command === "cleanup_import_source") {
    return Promise.resolve(undefined as T);
  }
  if (command === "bootstrap_workspace") {
    return Promise.resolve(currentSnapshot() as T);
  }
  if (command === "note_lock_state" || command === "relock_note_lock") {
    return Promise.resolve({
      configured: false,
      unlocked: false,
      kind: null,
      hint: null,
      failedAttempts: 0,
      nextAttemptAt: null,
      lockedNoteCount: 0,
    } as T);
  }
  if (command === "read_locked_documents") {
    return Promise.resolve([] as T);
  }
  if (command === "search_index_status" || command === "rebuild_search_index") {
    const noteCount = currentSnapshot().nodes.length;
    return Promise.resolve({
      indexVersion: 1,
      currentVersion: 1,
      indexedNotes: noteCount,
      noteCount,
      needsRebuild: false,
    } as T);
  }
  if (command === "search_workspace") {
    return Promise.resolve([
      {
        noteId: "note-alpha",
        title: "Alpha note",
        snippet: `Content matching ${arguments_.query ?? ""}`,
        score: 1,
      },
    ] as T);
  }
  if (command === "read_history_version") {
    return Promise.resolve({
      noteId: arguments_.noteId ?? "note-alpha",
      versionId: arguments_.versionId ?? "version-alpha-1",
      createdAt: 1_752_999_990_000,
      summary: "Earlier alpha version",
      revision: 0,
      markdown: "restored alpha version",
    } as T);
  }
  if (command === "workspace_storage_path") {
    return Promise.resolve("/tmp/skriuw-e2e/workspace.db" as T);
  }
  if (command === "reveal_workspace_storage" || command === "cancel_workspace_maintenance") {
    return Promise.resolve((command === "cancel_workspace_maintenance") as T);
  }
  if (command === "export_workspace_archive") {
    return Promise.resolve({
      nodes: currentSnapshot().nodes.length,
      documents: currentSnapshot().documents.length,
      exportedAt: 1_753_000_000_000,
      fileName: "skriuw-e2e-export.json",
    } as T);
  }
  if (command === "import_workspace_archive") {
    return Promise.resolve({
      nodes: currentSnapshot().nodes.length,
      documents: currentSnapshot().documents.length,
      safetyBackupFileName: "pre-import-e2e.sqlite",
      snapshot: currentSnapshot(),
    } as T);
  }
  if (command === "create_workspace_backup") {
    backupCreated = true;
    return Promise.resolve({
      status: "created",
      artifactFileName: "skriuw-backup-e2e.sqlite",
      pruned: 0,
      nextDueAt: 1_753_021_600_000,
    } as T);
  }
  if (command === "list_workspace_recovery") {
    return Promise.resolve({
      manifest: backupCreated
        ? {
            manifestVersion: 1,
            generatedAt: 1_753_000_000_000,
            policy: {
              cadenceMs: 21_600_000,
              maxArtifacts: 28,
              maxAgeMs: 2_592_000_000,
            },
            artifacts: [
              {
                filename: "skriuw-backup-e2e.sqlite",
                createdAt: 1_753_000_000_000,
                sizeBytes: 4096,
                sha256: "e2e",
                schemaVersion: 2,
                migrationFingerprint: "e2e",
                verified: true,
              },
            ],
            pendingDeletions: [],
          }
        : null,
      rollbacks: backupCreated
        ? [
            {
              fileName: "rollback-e2e.sqlite",
              createdAt: 1_752_999_000_000,
              sizeBytes: 4096,
            },
          ]
        : [],
    } as T);
  }
  if (command === "restore_workspace_backup") {
    return Promise.resolve({
      status: "replaced",
      snapshot: currentSnapshot(),
      rollbackFileName: "rollback-e2e.sqlite",
      failure: null,
    } as T);
  }
  if (command === "read_sync_capability" || command === "accept_older_device_pause") {
    return Promise.resolve({
      viewVersion: 1,
      ownCapability: 1,
      lowestPeerCapability: null,
      peerCapabilityAt: null,
      pauseAcceptedAt: null,
      deferred: 0,
      archiveIncomplete: null,
      newOperations: "open",
    } as T);
  }
  if (command === "read_calendar_range") {
    return Promise.resolve(
      calendarRange(arguments_.from ?? "", arguments_.to ?? "", arguments_.zone ?? "UTC") as T,
    );
  }
  if (command === "google_calendar_connections") {
    return Promise.resolve([] as T);
  }
  if (command === "read_calendar_event") {
    return Promise.resolve(null as T);
  }
  return Promise.reject(new Error(`unexpected workflow bridge call: ${command}`));
}
