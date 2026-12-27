import { commitOperations } from "@/store/commit";
import { showToast } from "@/shared/ui/toast";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { isNodeLocked, sealedNoteIds } from "../state/model";
import { relockNotes } from "./backend";
import { requestLockDialog } from "./dialog-requests";
import { t } from "@/shared/i18n/translate";

function reportFailure(action: "Locking" | "Unlocking") {
  return (error: unknown) => {
    console.error(`${action} failed`, error);
    const key = action === "Locking" ? "lock.lockingFailed" : "lock.unlockingFailed";
    showToast({ message: t(key, { error: String(error) }) });
  };
}

function lockedMessage(node: { id: string; kind: string }): string {
  if (node.id === JOURNAL_ROOT_ID) return t("lock.journalLocked");
  return node.kind === "folder" ? t("lock.folderLocked") : t("lock.noteLocked");
}

function unlockedMessage(node: { id: string; kind: string }): string {
  if (node.id === JOURNAL_ROOT_ID) return t("lock.journalUnlocked");
  return node.kind === "folder" ? t("lock.folderUnlocked") : t("lock.noteUnlocked");
}

/**
 * Runs `action` once the session can seal and open bodies: sets up the lock
 * first when none exists, asks for the secret when the session is locked.
 */
export function withUnlockedSession(store: RendererStore, action: () => void): void {
  const lock = store.getState().noteLock;
  if (!lock.configured) {
    requestLockDialog({ kind: "setup", onReady: action });
    return;
  }
  if (!lock.unlocked) {
    requestLockDialog({ kind: "unlock", onReady: action });
    return;
  }
  action();
}

/**
 * @name withOpenedNotes
 * @description Runs a change that rewrites note bodies only once no note is
 * sealed, asking for the secret first, so locked notes are not left behind.
 *
 * @example
 * withOpenedNotes(store, () => mergeInto(source, targetId));
 */
export function withOpenedNotes(store: RendererStore, action: () => void): void {
  if (sealedNoteIds(store.getState()).length === 0) {
    action();
    return;
  }
  if (!store.getState().noteLock.unlocked) {
    showToast({ message: t("lock.unlockToChangeLocked") });
  }
  withUnlockedSession(store, action);
}

export function lockNode(store: RendererStore, id: string): void {
  withUnlockedSession(store, () => {
    const node = store.getState().nodes.get(id);
    if (!node) {
      return;
    }
    void commitOperations(store, [{ type: "set_node_locked", id, locked: true, at: Date.now() }])
      .then(() => relockNotes(store))
      .then(() => {
        showToast({ message: lockedMessage(node) });
      })
      .catch(reportFailure("Locking"));
  });
}

export function unlockNodeForever(store: RendererStore, id: string): void {
  withUnlockedSession(store, () => {
    const node = store.getState().nodes.get(id);
    if (!node) {
      return;
    }
    void commitOperations(store, [{ type: "set_node_locked", id, locked: false, at: Date.now() }])
      .then(() => {
        showToast({ message: unlockedMessage(node) });
      })
      .catch(reportFailure("Unlocking"));
  });
}

export function toggleNodeLock(store: RendererStore, id: string): void {
  if (isNodeLocked(store.getState(), id)) {
    unlockNodeForever(store, id);
  } else {
    lockNode(store, id);
  }
}

export function requestSessionUnlock(): void {
  requestLockDialog({ kind: "unlock" });
}
