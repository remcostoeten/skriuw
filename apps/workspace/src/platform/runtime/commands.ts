import { encodeBase64 } from "@/shared/text/base64";
import { invoke, isBrowserRuntime } from "./runtime";
import { downloadBytes } from "@/platform/browser/files";
import type { ArchiveExportReport, ArchiveImportReport } from "@/platform/ports/archive";
import type { MediaBlobPayload } from "@/platform/ports/media";
import type {
  NoteLockState,
  OperationAck,
  SearchHit,
  SearchIndexStatus,
  SyncCapabilityView,
  WorkspaceDelta,
  CalendarConnection,
  CalendarEvent,
  CalendarEventDetail,
  CalendarRange,
  WorkspaceDocument,
  WorkspaceOperationEnvelope,
  WorkspaceSnapshot,
} from "@skriuw/renderer-core/contracts/workspace";
import type { GoogleCalendarWrite } from "@skriuw/renderer-core/calendar/google-writes";
import type { SplitCalendarSeries } from "@skriuw/renderer-core/calendar/transfer";
import type {
  NoteLockSecretInput,
  SlotAdoption,
  StoredImagePayload,
  SyncRecoveryView,
  WorkspaceSyncStatus,
} from "@skriuw/renderer-core/bridge/port";

export type HistoryVersionContent = {
  noteId: string;
  versionId: string;
  createdAt: number;
  summary: string;
  revision: number;
  markdown: string;
};

export type BrowserStorageCapabilities = {
  opfs: boolean;
  crossOriginIsolated: boolean;
};

export function browserStorageCapabilities(): Promise<BrowserStorageCapabilities> {
  return invoke<BrowserStorageCapabilities>("browser_storage_capabilities");
}

export function bootstrapWorkspace(): Promise<WorkspaceSnapshot> {
  return invoke<WorkspaceSnapshot>("bootstrap_workspace");
}

/**
 * How many workspace changes the desktop shell has published so far. Desktop
 * only; `index.html` reads the matching epoch with its early snapshot.
 */
export function workspaceEventEpoch(): Promise<number> {
  return invoke<number>("workspace_event_epoch");
}

/**
 * The current bodies and node records for specific notes, for reconciling a
 * remote change without re-reading the whole workspace.
 */
export function readWorkspaceDelta(ids: readonly string[]): Promise<WorkspaceDelta> {
  return invoke<WorkspaceDelta>("read_workspace_delta", { ids: [...ids] });
}

/** The occurrences that touch the days `from` to `to` (exclusive) in `zone`. */
export function readCalendarRange(from: string, to: string, zone: string): Promise<CalendarRange> {
  return invoke<CalendarRange>("read_calendar_range", { from, to, zone });
}

export function readCalendarEvent(eventId: string): Promise<CalendarEventDetail | null> {
  return invoke<CalendarEventDetail | null>("read_calendar_event", { eventId });
}

/** The events of an `.ics` file, ready to import into a calendar. Desktop only. */
export function readCalendarFile(contents: string): Promise<CalendarEvent[]> {
  return invoke<CalendarEvent[]>("read_calendar_file", { contents });
}

/** One calendar as `.ics` text. Desktop only. */
export function writeCalendarFile(calendarId: string, name: string): Promise<string> {
  return invoke<string>("write_calendar_file", { calendarId, name });
}

export function googleCalendarConnections(): Promise<CalendarConnection[]> {
  return invoke<CalendarConnection[]>("google_calendar_connections");
}

/** Opens Google or Microsoft sign-in in the browser and pulls the account's calendars. */
export function googleCalendarConnect(
  provider: "google" | "outlook" = "google",
): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("google_calendar_connect", { provider });
}

/**
 * @name caldavCalendarConnect
 * @description Connects an Apple ID with an app-specific password and pulls
 * its calendars. Desktop only.
 * @example await caldavCalendarConnect("me@icloud.com", "abcd-efgh-ijkl-mnop")
 */
export function caldavCalendarConnect(
  account: string,
  password: string,
): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("caldav_calendar_connect", { account, password });
}

/**
 * @name icsCalendarConnect
 * @description Subscribes to a calendar link (`https` or `webcal`) and pulls its
 * events, read-only. Without a name the calendar keeps the one in the file.
 * Desktop only.
 * @example await icsCalendarConnect("webcal://example.com/work.ics", "Work")
 */
export function icsCalendarConnect(url: string, name: string | null): Promise<CalendarConnection> {
  return invoke<CalendarConnection>("ics_calendar_connect", { url, name });
}

export function googleCalendarDisconnect(id: string): Promise<void> {
  return invoke<void>("google_calendar_disconnect", { id });
}

/** Pulls connected accounts. A background pull never opens a sign-in window. */
export function googleCalendarSync(background = false): Promise<void> {
  return invoke<void>("google_calendar_sync", { background });
}

export function googleCalendarWrite(change: GoogleCalendarWrite): Promise<void> {
  return invoke<void>("google_calendar_write", { change });
}

/**
 * @name planCalendarSplit
 * @description The split that ends a series before the date `at` and starts
 * `tail` there, with the rule and changed dates divided.
 * @example await planCalendarSplit(master.id, "2026-12-15T09:00:00", tail)
 */
export function planCalendarSplit(
  seriesId: string,
  at: string,
  tail: CalendarEvent,
): Promise<SplitCalendarSeries> {
  return invoke<SplitCalendarSeries>("plan_calendar_split", { seriesId, at, tail });
}

/**
 * @name googleCalendarEvent
 * @description One Google event as Google stores it, read live.
 * @example await googleCalendarEvent(event.id)
 */
export function googleCalendarEvent(eventId: string): Promise<Record<string, unknown> | null> {
  return invoke<Record<string, unknown> | null>("google_calendar_event", { eventId });
}

export function loadSidebarExpansion(): Promise<string[] | null> {
  return invoke<string[] | null>("load_sidebar_expansion");
}

export function saveSidebarExpansion(folderIds: readonly string[]): Promise<void> {
  return invoke<void>("save_sidebar_expansion", { folderIds });
}

export function loadPaneLayout(): Promise<string | null> {
  return invoke<string | null>("load_pane_layout");
}

export function savePaneLayout(layoutJson: string): Promise<void> {
  return invoke<void>("save_pane_layout", { layoutJson });
}

export function applyWorkspaceOperations(
  operations: WorkspaceOperationEnvelope[],
): Promise<OperationAck> {
  return invoke<OperationAck>("apply_workspace_operations", { operations });
}

/**
 * Shows and focuses the hidden main window. Does nothing once it is visible.
 */
export function revealMainWindow(): Promise<void> {
  return invoke<void>("reveal_main_window_command");
}

export function closeWorkspaceWindow(): Promise<void> {
  return invoke<void>("close_workspace_window");
}

export function loadAuthToken(): Promise<string | null> {
  return invoke<string | null>("load_auth_token");
}

export function storeAuthToken(token: string): Promise<void> {
  return invoke<void>("store_auth_token", { token });
}

export function clearAuthToken(): Promise<void> {
  return invoke<void>("clear_auth_token");
}

export function workspaceSyncStatus(): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("workspace_sync_status");
}

/**
 * Points this installation at the signed-in account's own local workspace
 * before sync connects, so a second account is routed to its own storage
 * instead of colliding with the workspace another account already owns.
 *
 * `switched` means the runtime is restarting or reloading onto that storage:
 * the call does not return on the desktop and nothing after it should run.
 */
export function adoptWorkspaceSlot(workspaceId: string): Promise<SlotAdoption> {
  return invoke<SlotAdoption>("adopt_workspace_slot", { workspaceId });
}

/**
 * Leaves the signed-out account's local workspace for storage no account owns.
 * The account's notes stay on this device for its next sign-in. The browser
 * navigates to the site root and the desktop restarts onto the signed-out
 * storage, so nothing after it runs; when the runtime already shows signed-out
 * storage the desktop returns without restarting.
 */
export function leaveAccountWorkspace(): Promise<void> {
  return invoke<void>("leave_account_workspace");
}

/** Cloud workspace that owns the local store, or null while it is unclaimed. */
export function activeWorkspaceSlot(): Promise<string | null> {
  return invoke<string | null>("active_workspace_slot");
}

export function connectWorkspaceSync(token: string, baseUrl: string): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("connect_workspace_sync", { token, baseUrl });
}

export function pauseWorkspaceSync(): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("disconnect_workspace_sync");
}

export function retryWorkspaceSync(): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("retry_workspace_sync");
}

/** Asks the coordinator for an immediate cycle without touching its configuration. */
export function refreshWorkspaceSync(): Promise<WorkspaceSyncStatus> {
  return invoke<WorkspaceSyncStatus>("refresh_workspace_sync");
}

export function setWorkspaceSyncOnline(online: boolean): Promise<void> {
  return invoke<void>("set_workspace_sync_online", { online });
}

export function setWorkspaceSyncVisibility(visible: boolean, focused: boolean): Promise<void> {
  return invoke<void>("set_workspace_sync_visibility", { visible, focused });
}

/**
 * What the settings surface renders about a workspace's end-to-end
 * encryption. Key material never crosses this boundary: the recovery code is
 * returned exactly once, when encryption is first enabled.
 */
export type WorkspaceEncryptionState = {
  enabled: boolean;
  linked: boolean;
  keyId: string | null;
  sealedCheckpointAt: number | null;
};

export function workspaceEncryptionState(): Promise<WorkspaceEncryptionState> {
  return invoke<WorkspaceEncryptionState>("workspace_encryption_state");
}

export function enableWorkspaceEncryption(): Promise<string> {
  return invoke<string>("enable_workspace_encryption");
}

export function unlockWorkspaceEncryption(recoveryCode: string): Promise<WorkspaceEncryptionState> {
  return invoke<WorkspaceEncryptionState>("unlock_workspace_encryption", { recoveryCode });
}

export function readSyncCapability(): Promise<SyncCapabilityView> {
  return invoke<SyncCapabilityView>("read_sync_capability");
}

export function acceptOlderDevicePause(): Promise<SyncCapabilityView> {
  return invoke<SyncCapabilityView>("accept_older_device_pause", { nowMs: Date.now() });
}

export function listBlockedSyncOperations(): Promise<SyncRecoveryView> {
  return invoke<SyncRecoveryView>("list_blocked_sync_operations");
}

export function retryBlockedSyncOperation(blockedId: string): Promise<SyncRecoveryView> {
  return invoke<SyncRecoveryView>("retry_blocked_sync_operation", { blockedId });
}

export function discardBlockedSyncOperation(blockedId: string): Promise<SyncRecoveryView> {
  return invoke<SyncRecoveryView>("discard_blocked_sync_operation", { blockedId });
}

export function searchWorkspace(
  query: string,
  limit: number,
  noteIds: readonly string[] | null = null,
): Promise<SearchHit[]> {
  return invoke<SearchHit[]>("search_workspace", { query, limit, noteIds });
}

export function searchIndexStatus(): Promise<SearchIndexStatus> {
  return invoke<SearchIndexStatus>("search_index_status");
}

export function rebuildSearchIndex(): Promise<SearchIndexStatus> {
  return invoke<SearchIndexStatus>("rebuild_search_index");
}

export function readHistoryVersion(
  noteId: string,
  versionId: string,
): Promise<HistoryVersionContent> {
  return invoke<HistoryVersionContent>("read_history_version", { noteId, versionId });
}

export function workspaceStoragePath(): Promise<string> {
  return invoke<string>("workspace_storage_path");
}

export function revealWorkspaceStorage(): Promise<void> {
  return invoke<void>("reveal_workspace_storage");
}

export function revealWorkspaceImages(): Promise<void> {
  return invoke<void>("reveal_workspace_images");
}

export function relocateWorkspaceStorage(targetDir: string): Promise<void> {
  return invoke<void>("relocate_workspace_storage", { targetDir });
}

export function clearAllData(): Promise<void> {
  return invoke<void>("clear_all_data");
}

export { openExternalUrl } from "./external-links";

export type BackupRotationReport = {
  status: "created" | "skipped";
  artifactFileName: string | null;
  pruned: number;
  nextDueAt: number | null;
};

export type RecoveryArtifact = {
  filename: string;
  createdAt: number;
  sizeBytes: number;
  sha256: string;
  schemaVersion: number;
  migrationFingerprint: string;
  verified: boolean;
};

export type RecoveryInventory = {
  manifest: {
    manifestVersion: number;
    generatedAt: number;
    policy: { cadenceMs: number; maxArtifacts: number; maxAgeMs: number };
    artifacts: RecoveryArtifact[];
    pendingDeletions: RecoveryArtifact[];
  } | null;
  rollbacks: {
    fileName: string;
    createdAt: number;
    sizeBytes: number;
  }[];
};

export type DatabaseSwapReport = {
  status: "replaced" | "rolledBack";
  snapshot: WorkspaceSnapshot;
  rollbackFileName: string | null;
  failure: string | null;
};

/**
 * @name exportWorkspaceArchive
 * @description Writes the portable archive, into the app's own export folder
 * unless the desktop is given another. The browser downloads it.
 *
 * @example
 * await exportWorkspaceArchive("/home/ada/Documents");
 */
export function exportWorkspaceArchive(targetDir?: string): Promise<ArchiveExportReport> {
  return invoke<ArchiveExportReport>("export_workspace_archive", { targetDir });
}

export function importWorkspaceArchive(archivePath: string): Promise<ArchiveImportReport> {
  return invoke<ArchiveImportReport>("import_workspace_archive", { archivePath });
}

export function createWorkspaceBackup(force: boolean): Promise<BackupRotationReport> {
  return invoke<BackupRotationReport>("create_workspace_backup", { force });
}

export function listWorkspaceRecovery(): Promise<RecoveryInventory> {
  return invoke<RecoveryInventory>("list_workspace_recovery");
}

export function restoreWorkspaceBackup(artifactFileName: string): Promise<DatabaseSwapReport> {
  return invoke<DatabaseSwapReport>("restore_workspace_backup", { artifactFileName });
}

export function cancelWorkspaceMaintenance(): Promise<boolean> {
  return invoke<boolean>("cancel_workspace_maintenance");
}

export type MarkdownExportEntryPayload = {
  relativePath: string;
  kind: "folder" | "note" | "image";
  markdown: string | null;
  contentHash?: string;
  mimeType?: string;
};

export type MarkdownTreePayload = {
  directories: string[];
  files: {
    relativePath: string;
    content: string;
    createdAt: number | null;
    modifiedAt: number | null;
  }[];
  assets: string[];
  unsupported: string[];
  skipped: number;
};

export function pickDirectory(title: string): Promise<string | null> {
  return invoke<string | null>("pick_directory", { title });
}

export function pickImportFile(
  title: string,
  extensions?: readonly string[],
): Promise<string | null> {
  return invoke<string | null>("pick_import_file", { title, extensions });
}

export function pickImportFiles(title: string): Promise<string[]> {
  return invoke<string[]>("pick_import_files", { title });
}

/**
 * @name saveTextFile
 * @description Saves text to a file the user picks: a native save dialog on
 * the desktop, a download in the browser. Resolves to where it was saved, or
 * null when the user cancels.
 * @example
 * await saveTextFile("Save drawing", "Sketch.excalidraw", "excalidraw", text);
 */
export function saveTextFile(
  title: string,
  fileName: string,
  extension: string,
  contents: string,
): Promise<string | null> {
  return invoke<string | null>("save_text_file", { title, fileName, extension, contents });
}

/** Like `saveTextFile`, for bytes that are not text, such as a Word document. */
export function saveBinaryFile(
  title: string,
  fileName: string,
  extension: string,
  contents: Uint8Array,
): Promise<string | null> {
  if (isBrowserRuntime()) {
    downloadBytes(fileName, contents);
    return Promise.resolve(fileName);
  }
  return invoke<string | null>("save_binary_file", {
    title,
    fileName,
    extension,
    contentsBase64: encodeBase64(contents),
  });
}

export function exportMarkdownTree(
  entries: MarkdownExportEntryPayload[],
  targetDir: string,
): Promise<void> {
  return invoke<void>("export_markdown_tree", { entries, targetDir });
}

/**
 * @name exportStaticSite
 * @description Writes a published folder into a new directory under
 * `targetDir`, never into an existing one. Resolves to the created path.
 * Desktop only.
 * @example
 * const siteDir = await exportStaticSite(entries, "/home/me/sites", "trips-site");
 */
export function exportStaticSite(
  entries: MarkdownExportEntryPayload[],
  targetDir: string,
  folderName: string,
): Promise<string> {
  return invoke<string>("export_static_site", { entries, targetDir, folderName });
}

export function readMarkdownTree(sourceDir: string): Promise<MarkdownTreePayload> {
  return invoke<MarkdownTreePayload>("read_markdown_tree", { sourceDir });
}

export type PreparedImportSourcePayload = {
  rootPath: string;
  assetRoot: string;
  temporary: boolean;
  tree: MarkdownTreePayload;
};

export function prepareImportSource(sourcePath: string): Promise<PreparedImportSourcePayload> {
  return invoke<PreparedImportSourcePayload>("prepare_import_source", {
    sourcePath,
  });
}

export function prepareImportSources(sourcePaths: string[]): Promise<PreparedImportSourcePayload> {
  return invoke<PreparedImportSourcePayload>("prepare_import_sources", {
    sourcePaths,
  });
}

export function takeOpenedFiles(): Promise<string[]> {
  return invoke<string[]>("take_opened_files");
}

/** Task titles captured by the desktop quick add shortcut or command line. */
export function takeQuickAddTasks(): Promise<string[]> {
  return invoke<string[]>("take_quick_add_tasks");
}

export type QuickAddStatus = {
  enabled: boolean;
  accelerator: string;
  /** False when this session cannot register a system wide shortcut at all. */
  available: boolean;
  problem: string | null;
  /** The command a desktop's own shortcut settings can run instead. */
  command: string;
};

export function quickAddShortcutStatus(): Promise<QuickAddStatus> {
  return invoke<QuickAddStatus>("quick_add_shortcut_status");
}

export function configureQuickAddShortcut(
  enabled: boolean,
  accelerator: string,
): Promise<QuickAddStatus> {
  return invoke<QuickAddStatus>("configure_quick_add_shortcut", { enabled, accelerator });
}

export type SemanticSearchStatus = {
  enabled: boolean;
  model: string;
  indexed: number;
  total: number;
  indexing: boolean;
  problem: string | null;
};

export function semanticSearchStatus(): Promise<SemanticSearchStatus> {
  return invoke<SemanticSearchStatus>("semantic_search_status");
}

export function configureSemanticSearch(
  enabled: boolean,
  model: string,
): Promise<SemanticSearchStatus> {
  return invoke<SemanticSearchStatus>("configure_semantic_search", { enabled, model });
}

export function rebuildSemanticIndex(): Promise<SemanticSearchStatus> {
  return invoke<SemanticSearchStatus>("rebuild_semantic_index");
}

/** Notes close in meaning to `query`; empty while semantic search is off. */
export function semanticSearch(query: string, limit: number): Promise<SearchHit[]> {
  return invoke<SearchHit[]>("semantic_search", { query, limit });
}

export function cleanupImportSource(rootPath: string): Promise<void> {
  return invoke<void>("cleanup_import_source", { rootPath });
}

export function storeNoteImage(bytes: Uint8Array): Promise<StoredImagePayload> {
  return invoke<StoredImagePayload>("store_note_image", bytes);
}

/**
 * Downloads a remote image and stores it as a workspace blob. Only the desktop
 * shell can do this: the renderer's content policy forbids requests to
 * arbitrary hosts, and notes never load remote media directly.
 */
export function downloadRemoteMedia(url: string): Promise<StoredImagePayload> {
  return invoke<StoredImagePayload>("download_remote_media", { url });
}

export function readNoteImageBlob(contentHash: string, mimeType: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("read_note_image_blob", { contentHash, mimeType });
}

export function listMediaBlobs(): Promise<MediaBlobPayload[]> {
  return invoke<MediaBlobPayload[]>("list_media_blobs");
}

export function deleteMediaBlob(contentHash: string, mimeType: string): Promise<void> {
  return invoke<void>("delete_media_blob", { contentHash, mimeType });
}

/**
 * Shows one stored file in the desktop file manager. The browser runtime has no
 * filesystem to reveal, so callers gate this on {@link isBrowserRuntime}.
 */
export function revealMediaBlob(contentHash: string, mimeType: string): Promise<void> {
  return invoke<void>("reveal_media_blob", { contentHash, mimeType });
}

/**
 * `liveContentHashes` is only consulted by the browser runtime, which has no
 * database-side view of attachments; the desktop backend derives the live
 * set from its own images table and ignores the argument.
 */
/**
 * Copies one stored attachment to a path the user picks. Desktop only; the
 * browser downloads the blob instead.
 */
export function saveMediaCopy(
  contentHash: string,
  mimeType: string,
  fileName: string,
): Promise<string | null> {
  return invoke<string | null>("save_media_copy", { contentHash, mimeType, fileName });
}

export function sweepUnusedMediaBlobs(liveContentHashes: readonly string[]): Promise<number> {
  return invoke<number>("sweep_unused_media_blobs", { liveContentHashes });
}

export function noteMediaPath(contentHash: string, mimeType: string): Promise<string> {
  return invoke<string>("note_media_path", { contentHash, mimeType });
}

export function importMarkdownImage(
  sourceDir: string,
  relativePath: string,
): Promise<StoredImagePayload> {
  return invoke<StoredImagePayload>("import_markdown_image", { sourceDir, relativePath });
}

export function noteLockState(): Promise<NoteLockState> {
  return invoke<NoteLockState>("note_lock_state");
}

/** Installs the note lock and returns the recovery code, shown exactly once. */
export function configureNoteLock(input: NoteLockSecretInput): Promise<string> {
  return invoke<string>("configure_note_lock", input);
}

export function unlockNoteLock(secret: string): Promise<NoteLockState> {
  return invoke<NoteLockState>("unlock_note_lock", { secret });
}

export function recoverNoteLock(
  recoveryCode: string,
  input: NoteLockSecretInput,
): Promise<NoteLockState> {
  return invoke<NoteLockState>("recover_note_lock", { recoveryCode, ...input });
}

export function changeNoteLockSecret(input: NoteLockSecretInput): Promise<NoteLockState> {
  return invoke<NoteLockState>("change_note_lock_secret", input);
}

export function relockNoteLock(): Promise<NoteLockState> {
  return invoke<NoteLockState>("relock_note_lock");
}

export function readLockedDocuments(
  noteIds: readonly string[] | null = null,
): Promise<WorkspaceDocument[]> {
  return invoke<WorkspaceDocument[]>("read_locked_documents", {
    noteIds: noteIds ? [...noteIds] : null,
  });
}

export function removeNoteLock(): Promise<OperationAck> {
  return invoke<OperationAck>("remove_note_lock");
}

export type UpdateInstallMethod = "inApp" | "packageManager";

export function updateInstallMethod(): Promise<UpdateInstallMethod> {
  return invoke<UpdateInstallMethod>("update_install_method");
}

export type ImageTextStatusPayload = {
  enabled: boolean;
  pending: number;
};

/** Whether text in images is searchable on this device. Desktop only. */
export function imageTextStatus(): Promise<ImageTextStatusPayload> {
  return invoke<ImageTextStatusPayload>("image_text_status");
}

/**
 * @name setImageTextSearch
 * @description Turns local image text recognition on, which downloads the
 * models once, or off, which removes them and the recognized text.
 * @example
 * await setImageTextSearch(true);
 */
export function setImageTextSearch(enabled: boolean): Promise<void> {
  return invoke<void>("set_image_text_search", { enabled });
}
