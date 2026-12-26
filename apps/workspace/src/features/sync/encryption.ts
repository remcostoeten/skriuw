import { t } from "@/shared/i18n/translate";
import type { WorkspaceEncryptionState } from "@/platform/runtime/commands";
import type { WorkspaceSyncStatus } from "@skriuw/renderer-core/bridge/port";

/** Blocked sync reasons that only a recovery code can clear. */
export const ENCRYPTION_KEY_REQUIRED_REASON = "encryption_key_required";
export const SEALED_CONTENT_UNREADABLE_REASON = "sealed_content_unreadable";

export type EncryptionStage =
  /** The workspace is not linked to the cloud, so there is nothing to encrypt. */
  | "unlinked"
  /** Linked and replicating in the clear. */
  | "off"
  /** Just enabled: the recovery code is on screen and shown only now. */
  | "revealed"
  /** Encrypted, and this device holds the key. */
  | "on"
  /**
   * Sync is parked for want of a usable key: another device encrypted the
   * workspace, or the key this device holds is not the workspace key. Either
   * way only the recovery code clears it.
   */
  | "locked";

export function encryptionStage(
  state: WorkspaceEncryptionState | null,
  status: WorkspaceSyncStatus,
  revealedRecoveryCode: string | null,
): EncryptionStage {
  if (revealedRecoveryCode !== null) return "revealed";
  if (state === null || !state.linked) return "unlinked";
  if (encryptionKeyRequired(status)) return "locked";
  return state.enabled ? "on" : "off";
}

/** Whether the current sync state is stopped for want of a workspace key. */
export function encryptionKeyRequired(status: WorkspaceSyncStatus): boolean {
  return (
    status.state === "blocked" &&
    (status.reason === ENCRYPTION_KEY_REQUIRED_REASON ||
      status.reason === SEALED_CONTENT_UNREADABLE_REASON)
  );
}

export function encryptionDescription(stage: EncryptionStage): string {
  switch (stage) {
    case "unlinked":
      return t("settingsAccount.encryptionConnectFirst");
    case "off":
      return t("settingsAccount.encryptionReadable");
    case "revealed":
      return t("settingsAccount.encryptionWriteDown");
    case "on":
      return t("settingsAccount.encryptionActive");
    case "locked":
      return t("settingsAccount.encryptionLocked");
  }
}

/** Whether the enable action should be offered and usable right now. */
export function canEnableEncryption(
  state: WorkspaceEncryptionState | null,
  status: WorkspaceSyncStatus,
): boolean {
  return encryptionStage(state, status, null) === "off";
}
