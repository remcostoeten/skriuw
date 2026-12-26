import { t } from "@/shared/i18n/translate";
import type { BrowserSyncProgress } from "@/platform/browser/sync-events";
import type { WorkspaceSyncStatus } from "@skriuw/renderer-core/bridge/port";
import { formatByteSize } from "@/shared/format/bytes";
import { blockedStateText } from "./blocked-operations";

/**
 * @name sameSyncStatus
 * @description Whether two polled sync statuses describe the same state, so a
 * poll that reports nothing new keeps the previous object and its readers stay
 * quiet.
 *
 * @example
 * setStatus((current) => (sameSyncStatus(current, latest) ? current : latest));
 */
export function sameSyncStatus(left: WorkspaceSyncStatus, right: WorkspaceSyncStatus): boolean {
  if (left.state === "retrying" && right.state === "retrying") {
    return left.nextAttemptAt === right.nextAttemptAt;
  }
  if (left.state === "blocked" && right.state === "blocked") {
    return left.reason === right.reason && left.detail === right.detail;
  }
  return left.state === right.state;
}

/** One-line human description of the workspace sync state for the settings row. */
export function syncDescription(status: WorkspaceSyncStatus, browser: boolean): string {
  switch (status.state) {
    case "localOnly":
      return t("settingsAccount.syncConnecting");
    case "connecting":
      return t("settingsAccount.syncConnectingDevice");
    case "upToDate":
      return t("settingsAccount.syncUpToDate");
    case "pending":
      return t("settingsAccount.syncPending");
    case "offline":
      return t("settingsAccount.syncOffline");
    case "authenticationRequired":
      return browser
        ? t("settingsAccount.syncSessionEnded")
        : t("settingsAccount.syncSignInReconnect");
    case "rehydrating":
      return t("settingsAccount.syncRebuilding");
    case "retrying":
      return t("settingsAccount.syncUnavailable");
    case "blocked":
      return blockedStateText(status.reason);
  }
}

/**
 * The coordinator's bounded detail for a blocked state, shown under the
 * description so the user sees what the cloud actually objected to.
 */
export function syncDetail(status: WorkspaceSyncStatus): string | null {
  if (status.state !== "blocked") return null;
  const detail = status.detail?.trim() ?? "";
  return detail.length > 0 ? detail : null;
}

/** Short status label for the account menu, where the settings prose is too long. */
export function syncSummary(status: WorkspaceSyncStatus): string {
  switch (status.state) {
    case "localOnly":
      return t("settingsAccount.summaryNotConnected");
    case "connecting":
      return t("settingsAccount.summaryConnecting");
    case "upToDate":
      return t("settingsAccount.summarySynced");
    case "pending":
      return t("settingsAccount.summaryUploading");
    case "offline":
      return t("settingsAccount.summaryOffline");
    case "authenticationRequired":
      return t("settingsAccount.summarySignIn");
    case "rehydrating":
      return t("settingsAccount.summaryRebuilding");
    case "retrying":
      return t("settingsAccount.summaryUnavailable");
    case "blocked":
      return t("settingsAccount.summaryBlocked");
  }
}

/**
 * Hydration or transfer progress stays visible only while a cycle can still be
 * running; a settled state hides it so completion and failure both read
 * through the normal status line.
 */
export function syncProgressVisible(status: WorkspaceSyncStatus, connectPending: boolean): boolean {
  return (
    connectPending ||
    status.state === "connecting" ||
    status.state === "pending" ||
    status.state === "rehydrating"
  );
}

const PROGRESS_PHASE_LABELS: Record<BrowserSyncProgress["phase"], string> = {
  get hydrating() {
    return t("settingsAccount.progressHydrating");
  },
  get downloading() {
    return t("settingsAccount.progressDownloading");
  },
  get uploading() {
    return t("settingsAccount.progressUploading");
  },
};

/** Screen-reader-friendly text for one browser sync progress notification. */
export function syncProgressText(progress: BrowserSyncProgress): string {
  const bytes =
    progress.expectedBytes !== null
      ? t("settingsAccount.progressBytes", {
          transferred: formatByteSize(progress.transferredBytes),
          expected: formatByteSize(progress.expectedBytes),
        })
      : formatByteSize(progress.transferredBytes);
  const chunks =
    progress.expectedChunks !== null
      ? t("settingsAccount.progressChunks", {
          transferred: progress.transferredChunks,
          expected: progress.expectedChunks,
        })
      : t("settingsAccount.chunkCount", { count: progress.transferredChunks });
  return `${PROGRESS_PHASE_LABELS[progress.phase]}: ${bytes} (${chunks}).`;
}
