import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { AppCommand } from "@/commands/registry";
import { targetNoteId } from "@/features/notes/target-note";
import { LockIcon, LockOpenIcon } from "@/shared/icons/static";
import { showToast } from "@/shared/ui/toast";
import { relockNotes, requestSessionUnlock, toggleNodeLock } from "./lock";
import { t } from "@/shared/i18n/translate";

export function lockCommands(store: RendererStore): AppCommand[] {
  return [
    {
      id: "toggle-lock-note",
      get label() {
        return t("lock.toggleNoteCommand");
      },
      group: "Actions",
      keywords: ["lock", "unlock", "pin code", "passcode", "private", "protect", "encrypt"],
      icon: <LockIcon size={15} />,
      shortcut: "toggleLockNote",
      enabled: (state) => targetNoteId(state) !== null,
      run: () => {
        const noteId = targetNoteId(store.getState());
        if (noteId) {
          toggleNodeLock(store, noteId);
        }
      },
    },
    {
      id: "toggle-lock-journal",
      get label() {
        return t("lock.toggleJournalCommand");
      },
      group: "Actions",
      keywords: ["lock", "unlock", "journal", "diary", "private", "protect", "encrypt"],
      icon: <LockIcon size={15} />,
      enabled: (state) => state.sourceNodes.has(JOURNAL_ROOT_ID),
      run: () => toggleNodeLock(store, JOURNAL_ROOT_ID),
    },
    {
      id: "lock-notes-now",
      get label() {
        return t("lock.lockNowCommand");
      },
      group: "Actions",
      keywords: ["lock", "relock", "close locked notes", "privacy"],
      icon: <LockIcon size={15} />,
      shortcut: "lockNotesNow",
      visible: (state) => state.noteLock?.configured === true,
      enabled: (state) => state.noteLock?.unlocked === true,
      run: () => {
        void relockNotes(store)
          .then(() => showToast({ message: t("lock.notesLocked") }))
          .catch((error: unknown) =>
            showToast({ message: t("lock.lockingFailed", { error: String(error) }) }),
          );
      },
    },
    {
      id: "unlock-notes",
      get label() {
        return t("lock.unlockNotesEllipsis");
      },
      group: "Actions",
      keywords: ["unlock", "pin", "passphrase", "locked notes"],
      icon: <LockOpenIcon size={15} />,
      visible: (state) => state.noteLock?.configured === true && !state.noteLock.unlocked,
      run: () => requestSessionUnlock(),
    },
  ];
}
