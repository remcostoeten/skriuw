import type { WorkspaceSyncStatus } from "../bridge/port";

export type SyncTone = "synced" | "syncing" | "offline" | "attention";

/** Whether sync is linked, so there is nothing to reconnect or enable. */
export function syncEnabled(status: WorkspaceSyncStatus): boolean {
  return status.state !== "localOnly" && status.state !== "authenticationRequired";
}

/**
 * @name syncTone
 * @description The coarse state a status dot or icon renders.
 *
 * @example
 * syncTone({ state: "pending" }); // "syncing"
 */
export function syncTone(status: WorkspaceSyncStatus): SyncTone {
  switch (status.state) {
    case "upToDate":
      return "synced";
    case "connecting":
    case "pending":
    case "rehydrating":
      return "syncing";
    case "localOnly":
    case "offline":
      return "offline";
    case "authenticationRequired":
    case "retrying":
    case "blocked":
      return "attention";
  }
}
