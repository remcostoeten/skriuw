import { useT } from "@/shared/i18n/use-t";
import { useState } from "react";
import { Select } from "@/shared/ui/select";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { cn } from "@skriuw/shared/helpers/cn";
import { showToast } from "@/shared/ui/toast";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import {
  AUTO_LOCK_OPTIONS,
  relockNotes,
  removeLock,
  requestLockDialog,
  requestSessionUnlock,
  withUnlockedSession,
} from "@/features/lock/lock";
import type { AutoLockChoice } from "@/features/lock/lock";
import { t, type MessageKey } from "@/shared/i18n/translate";
import {
  SettingToggle,
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonDanger,
  settingsRowDescription,
  settingsSection,
} from "@/shared/ui/settings-controls";
import { useEditableSettings } from "@/features/settings/use-editable-settings";
import type { SectionProps } from "@/features/settings-dialog/sections";

const AUTO_LOCK_LABELS = {
  "0": "settingsLock.autoLockNever",
  "1": "settingsLock.autoLockOne",
  "5": "settingsLock.autoLockFive",
  "15": "settingsLock.autoLockFifteen",
  "30": "settingsLock.autoLockThirty",
} as const satisfies Record<AutoLockChoice, MessageKey>;

function selectNoteLock(state: RendererState) {
  return state.noteLock;
}

function lockStatusText(configured: boolean, unlocked: boolean, count: number): string {
  if (!configured) {
    return t("settingsLock.noLockSetUpLockA");
  }
  const notes =
    count === 1 ? t("settingsLock.text1LockedNote") : t("settingsLock.lockedNotes", { count });
  return unlocked
    ? t("settingsLock.unlockedForSession", { notes })
    : t("settingsLock.lockedUntilSecret", { notes });
}

export function LockSection({ store }: SectionProps) {
  const t = useT();
  const { settings, change, changed } = useEditableSettings(store);
  const lock = useRendererSelector(store, selectNoteLock);
  const [busy, setBusy] = useState(false);
  const noun = lock.kind === "passphrase" ? t("settingsLock.passphrase") : t("settingsLock.pin");

  function run(action: string, work: () => Promise<unknown>): void {
    setBusy(true);
    void work()
      .catch((error: unknown) => {
        showToast({ message: t("settingsLock.actionFailed", { action, error: String(error) }) });
      })
      .finally(() => setBusy(false));
  }

  return (
    <section aria-label={t("settingsLock.privacyAndLockPreferences")} className={settingsSection}>
      <SettingsGroup
        id="note-lock"
        title={t("settingsLock.noteLock")}
        keywords={t("settingsLock.noteLockKeywords")}
      >
        <SettingsRow
          label={
            lock.configured
              ? t(
                  lock.kind === "passphrase"
                    ? "settingsLock.passphraseLock"
                    : "settingsLock.pinLock",
                )
              : t("settingsLock.notSetUp")
          }
          detail={lockStatusText(lock.configured, lock.unlocked, lock.lockedNoteCount)}
          notes={
            lock.configured && lock.hint ? (
              <span className={settingsRowDescription}>
                {t("settingsLock.hintPrefix")}
                {lock.hint}
              </span>
            ) : null
          }
        >
          <span className="flex flex-wrap items-center justify-end gap-1.5">
            {!lock.configured && (
              <button
                type="button"
                className={settingsButton}
                onClick={() => requestLockDialog({ kind: "setup" })}
              >
                {t("settingsLock.setUpLock")}
              </button>
            )}
            {lock.configured && !lock.unlocked && (
              <button type="button" className={settingsButton} onClick={requestSessionUnlock}>
                {t("settingsLock.unlockEllipsis")}
              </button>
            )}
            {lock.configured && lock.unlocked && (
              <button
                type="button"
                className={settingsButton}
                disabled={busy}
                onClick={() => run(t("settingsLock.locking"), () => relockNotes(store))}
              >
                {t("settingsLock.lockNow")}
              </button>
            )}
            {lock.configured && (
              <button
                type="button"
                className={settingsButton}
                onClick={() =>
                  withUnlockedSession(store, () => requestLockDialog({ kind: "change" }))
                }
              >
                {t("settingsLock.changePrefix")}
                {noun}…
              </button>
            )}
          </span>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        id="relocking"
        title={t("settingsLock.relocking")}
        keywords={t("settingsLock.relockKeywords")}
      >
        <SettingsRow
          label={t("settingsLock.lockAgainAutomatically")}
          detail={t("settingsLock.afterThisLongWithoutTypingClicking")}
          changed={changed("autoLockMinutes")}
        >
          <Select
            label={t("settingsLock.autoLockDelay")}
            value={String(settings.autoLockMinutes) as AutoLockChoice}
            options={AUTO_LOCK_OPTIONS.map(({ value }) => ({
              value,
              label: t(AUTO_LOCK_LABELS[value]),
            }))}
            onChange={(value) => change("autoLockMinutes", Number(value))}
            align="end"
          />
        </SettingsRow>
        <SettingToggle
          label={t("settingsLock.lockWhenTheWindowLosesFocus")}
          detail={t("settingsLock.closesLockedNotesTheMomentYou")}
          checked={settings.lockOnBlur}
          changed={changed("lockOnBlur")}
          onChange={(checked) => change("lockOnBlur", checked)}
        />
      </SettingsGroup>
      {lock.configured && (
        <SettingsGroup id="remove" title={t("settingsLock.remove")} tone="danger">
          <SettingsRow
            label={t("settingsLock.removeTheLock")}
            detail={
              <>
                {t("settingsLock.unlocksEveryLockedNoteForGood")}
                {noun}
                {t("settingsLock.andRecoveryCode")}
              </>
            }
          >
            <InlineConfirm
              confirmLabel={busy ? t("settingsLock.removing") : t("settingsLock.removeLock")}
              message={t("settingsLock.everyLockedNoteBecomesReadableAgain")}
              messagePlacement="stacked"
              renderIdle={(arm) => (
                <button
                  type="button"
                  className={cn(settingsButton, settingsButtonDanger)}
                  disabled={busy}
                  onClick={() => withUnlockedSession(store, arm)}
                >
                  {t("settingsLock.removeLockEllipsis")}
                </button>
              )}
              onConfirm={() =>
                run(t("settingsLock.removingTheLock"), async () => {
                  await removeLock(store);
                  showToast({ message: t("settingsLock.lockRemoved") });
                })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      )}
    </section>
  );
}
