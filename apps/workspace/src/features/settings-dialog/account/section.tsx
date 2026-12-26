import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import { useCloudSession } from "@/features/auth/cloud-session";
import { authConfiguration } from "@/features/auth/config";
import {
  activeWorkspaceSlot,
  clearAllData,
  discardBlockedSyncOperation,
  listBlockedSyncOperations,
  pauseWorkspaceSync,
  retryBlockedSyncOperation,
} from "@/platform/runtime/commands";
import type { BlockedSyncOperation, SyncRecoveryView } from "@skriuw/renderer-core/bridge/port";
import { formatRelativeTime } from "@/shared/format/relative-time";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { AccountAvatar } from "@/features/auth/account-avatar";
import { accountInitials } from "@/features/auth/account-identity";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { translatedSyncUpdateNotice } from "@/features/sync/update-notice";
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
import {
  blockedCauseText,
  blockedItemLabel,
  blockedItemRetryable,
} from "@/features/sync/blocked-operations";
import { Devices } from "./devices";
import { ExportBeforeDelete } from "./export-before-delete";
import { revokeAllNoteShares } from "@/features/sharing/share-api";
import {
  forgetAllNoteShares,
  loadNoteShares,
  useNoteShares,
} from "@/features/sharing/share-registry";
import {
  syncDescription,
  syncDetail,
  syncProgressText,
  syncProgressVisible,
} from "@/features/sync/status";
import { SyncEncryptionPanel } from "./encryption-panel";
import { useWorkspaceSync } from "@/features/sync/use-workspace-sync";
import { shortWorkspaceId, workspaceOwnershipText } from "./workspace-ownership";
import { deleteCloudAccount } from "@/features/auth/delete-account";
import { accountLifecycle } from "@/features/auth/account-lifecycle";

type AccountSectionProps = {
  store: RendererStore;
  /** Closes settings and opens the shell-level sign-in drawer; the drawer cannot render inside this modal dialog. */
  onRequestSignIn: () => void;
};

export function AccountSection({ store, onRequestSignIn }: AccountSectionProps) {
  const t = useT();
  const { user, isPending } = useCloudSession();
  const sync = useWorkspaceSync();
  const [recovery, setRecovery] = useState<SyncRecoveryView | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusyId, setRecoveryBusyId] = useState<string | null>(null);
  const [workspaceSlot, setWorkspaceSlot] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const unavailableReason = authConfiguration.available ? null : authConfiguration.reason;
  const browser = sync.browser;
  /** Encryption is a property of a linked workspace, so it waits for sync. */
  const signedIn = user !== null && !sync.signInRequired;

  useEffect(() => {
    let mounted = true;
    activeWorkspaceSlot().then(
      (slot) => {
        if (mounted) setWorkspaceSlot(slot);
      },
      (error: unknown) => {
        console.error(t("settingsAccount.couldNotReadTheActiveWorkspace"), error);
      },
    );
    return () => {
      mounted = false;
    };
  }, [user, sync.status.state]);

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    function load() {
      listBlockedSyncOperations().then(
        (view) => {
          if (!mounted) return;
          setRecovery(view);
          setRecoveryError(null);
        },
        (error: unknown) => {
          if (mounted) setRecoveryError(error instanceof Error ? error.message : String(error));
        },
      );
    }
    load();
    const interval = window.setInterval(load, 10_000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [user]);

  async function resolveBlocked(
    action: (blockedId: string) => Promise<SyncRecoveryView>,
    blockedId: string,
  ) {
    setRecoveryBusyId(blockedId);
    setRecoveryError(null);
    try {
      setRecovery(await action(blockedId));
      await sync.refresh();
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setRecoveryBusyId(null);
    }
  }

  async function deleteAccountAndData() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await accountLifecycle().flushPendingWork();
      await pauseWorkspaceSync();
      await deleteCloudAccount();
      await clearAllData();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
      setDeleteBusy(false);
    }
  }

  return (
    <section aria-label={t("settingsAccount.account")} className={settingsSection}>
      <SettingsGroup
        id="cloud"
        title={t("settingsAccount.skriuwCloud")}
        keywords={t("settingsAccount.cloudKeywords")}
      >
        <SettingsRow
          label={user ? user.name || user.email : t("settingsAccount.notSignedIn")}
          detail={
            user
              ? user.email
              : (unavailableReason ?? t("settingsAccount.useEmailAndPasswordToSign"))
          }
        >
          {user ? (
            <button type="button" className={settingsButton} onClick={sync.signOut}>
              {t("settingsAccount.signOut")}
            </button>
          ) : (
            <button
              type="button"
              className={settingsButton}
              disabled={isPending || unavailableReason !== null}
              onClick={onRequestSignIn}
            >
              {isPending ? t("settingsAccount.checking") : t("settingsAccount.signIn")}
            </button>
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settingsAccount.notesOnThisDevice")}
          detail={workspaceOwnershipText(workspaceSlot, user !== null)}
          notes={
            workspaceSlot !== null ? (
              <span className={settingsRowDescription}>
                {t("settingsAccount.workspaceStatus")}
                {shortWorkspaceId(workspaceSlot)}
              </span>
            ) : null
          }
        />
        {user ? (
          <SettingsRow
            label={t("settingsAccount.workspaceSync")}
            detail={sync.error ?? syncDescription(sync.status, browser)}
            notes={
              <>
                {syncDetail(sync.status) ? (
                  <span className={settingsRowDescription}>{syncDetail(sync.status)}</span>
                ) : null}
                {browser ? (
                  <span aria-live="polite" className={settingsRowDescription}>
                    {sync.progress && syncProgressVisible(sync.status, sync.pending)
                      ? syncProgressText(sync.progress)
                      : null}
                  </span>
                ) : null}
              </>
            }
          >
            {sync.signInRequired ? (
              <button
                type="button"
                className={settingsButton}
                disabled={unavailableReason !== null}
                onClick={onRequestSignIn}
              >
                {t("settingsAccount.signIn")}
              </button>
            ) : sync.status.state === "blocked" ? (
              <button
                type="button"
                className={settingsButton}
                disabled={sync.pending}
                onClick={sync.retry}
              >
                {sync.pending ? t("settingsAccount.retrying") : t("settingsAccount.retrySync")}
              </button>
            ) : null}
          </SettingsRow>
        ) : null}
      </SettingsGroup>
      {user ? (
        <AvatarPreference
          store={store}
          seed={user.id}
          initials={accountInitials(user.name, user.email)}
        />
      ) : null}
      {signedIn ? <SyncEncryptionPanel status={sync.status} /> : null}
      {signedIn ? <SyncUpdateNotice store={store} /> : null}
      {user ? (
        <BlockedChanges
          recovery={recovery}
          error={recoveryError}
          busyId={recoveryBusyId}
          onRetry={(blockedId) => void resolveBlocked(retryBlockedSyncOperation, blockedId)}
          onDiscard={(blockedId) => void resolveBlocked(discardBlockedSyncOperation, blockedId)}
        />
      ) : null}
      {user ? <Devices /> : null}
      {user ? <PublicLinks /> : null}
      {user ? (
        <SettingsGroup id="delete" title={t("settingsAccount.deleteAccount")} tone="danger">
          <ExportBeforeDelete disabled={deleteBusy} />
          <SettingsRow
            label={t("settingsAccount.deleteAccountAndAllData")}
            detail={t("settingsAccount.permanentlyDeletesYourCloudAccountSynced")}
            notes={
              deleteError ? (
                <span className="text-[11px] text-destructive" role="alert">
                  {deleteError}
                </span>
              ) : null
            }
          >
            <InlineConfirm
              className="shrink-0"
              confirmLabel={
                deleteBusy ? t("settingsAccount.deleting") : t("settingsAccount.deleteAccount")
              }
              message={t("settingsAccount.thisPermanentlyRemovesYourCloudAccount")}
              messagePlacement="stacked"
              onConfirm={() => void deleteAccountAndData()}
              renderIdle={(arm) => (
                <button
                  type="button"
                  className={`${settingsButton} ${settingsButtonDanger}`}
                  disabled={deleteBusy}
                  onClick={arm}
                >
                  {t("settingsAccount.deleteEllipsis")}
                </button>
              )}
            />
          </SettingsRow>
        </SettingsGroup>
      ) : null}
    </section>
  );
}

function PublicLinks() {
  const t = useT();
  const shares = useNoteShares();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = shares.status === "ready" ? shares.shares.size : 0;
  if (count === 0) return null;

  async function unshareAll() {
    setBusy(true);
    setError(null);
    try {
      await revokeAllNoteShares();
      forgetAllNoteShares();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      void loadNoteShares();
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsGroup id="links" title={t("settingsAccount.publicLinks")} tone="danger">
      <SettingsRow
        label={
          count === 1
            ? t("settingsAccount.oneSharedNote")
            : t("settingsAccount.sharedNotes", { count })
        }
        detail={t("settingsAccount.removeLinksDetail")}
        notes={
          error ? (
            <span className="text-[11px] text-destructive" role="alert">
              {error}
            </span>
          ) : null
        }
      >
        <InlineConfirm
          className="shrink-0"
          confirmLabel={busy ? t("settingsAccount.removing") : t("settingsAccount.removeAllLinks")}
          message={t("settingsAccount.linksStop")}
          messagePlacement="stacked"
          onConfirm={() => void unshareAll()}
          renderIdle={(arm) => (
            <button
              type="button"
              className={`${settingsButton} ${settingsButtonDanger}`}
              disabled={busy}
              onClick={arm}
            >
              {t("settingsAccount.removeAllEllipsis")}
            </button>
          )}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

type AvatarPreferenceProps = {
  store: RendererStore;
  seed: string;
  initials: string;
};

function AvatarPreference({ store, seed, initials }: AvatarPreferenceProps) {
  const t = useT();
  const { settings, change, changed } = useEditableSettings(store);
  return (
    <SettingsGroup
      id="avatar"
      title={t("settingsAccount.avatar")}
      preview={
        <span
          className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-border bg-theme-active text-[11px] font-medium tracking-[0.02em] text-foreground"
          aria-hidden="true"
        >
          <AccountAvatar seed={seed} initials={initials} facehash={settings.facehashAvatar} />
        </span>
      }
    >
      <SettingToggle
        label={t("settingsAccount.facehashAvatar")}
        detail={t("settingsAccount.showTheFaceGeneratedForYour")}
        checked={settings.facehashAvatar}
        changed={changed("facehashAvatar")}
        onChange={(checked) => change("facehashAvatar", checked)}
      />
    </SettingsGroup>
  );
}

type BlockedChangesProps = {
  recovery: SyncRecoveryView | null;
  error: string | null;
  busyId: string | null;
  onRetry: (blockedId: string) => void;
  onDiscard: (blockedId: string) => void;
};

function selectSyncCapability(state: RendererState) {
  return state.syncCapability;
}

function SyncUpdateNotice({ store }: { store: RendererStore }) {
  const t = useT();
  const notice = translatedSyncUpdateNotice(useRendererSelector(store, selectSyncCapability));
  if (notice === null) return null;
  return (
    <SettingsGroup id="sync-update" title={t("settingsAccount.waitingForUpdate")}>
      <p className="m-0 py-1.5 text-[12px] text-theme-secondary">{notice}</p>
    </SettingsGroup>
  );
}

function BlockedChanges({ recovery, error, busyId, onRetry, onDiscard }: BlockedChangesProps) {
  const t = useT();
  const blocked = recovery?.blocked ?? [];
  const discarded = recovery?.discarded ?? [];
  if (!error && blocked.length === 0 && discarded.length === 0) return null;
  return (
    <>
      {error || blocked.length > 0 ? (
        <SettingsGroup id="blocked" title={t("settingsAccount.blockedChanges")}>
          {error ? (
            <p role="alert" className="m-0 py-1.5 text-[11px] text-destructive">
              {error}
            </p>
          ) : null}
          <ul className="m-0 list-none p-0" aria-live="polite">
            {blocked.map((item) => (
              <BlockedChangeRow
                key={item.blockedId}
                item={item}
                busyId={busyId}
                onRetry={onRetry}
                onDiscard={onDiscard}
              />
            ))}
          </ul>
        </SettingsGroup>
      ) : null}
      {discarded.length > 0 ? (
        <SettingsGroup id="discarded" title={t("settingsAccount.discardedChanges")}>
          <ul className="m-0 list-none p-0">
            {discarded.map((item) => (
              <SettingsRow
                key={item.blockedId}
                as="li"
                label={blockedItemLabel(item)}
                detail={
                  <>
                    {t("settingsAccount.discardedPrefix")}
                    {formatRelativeTime(item.discardedAt)}
                    {t("settingsAccount.ItNeverUploadedAndOther")}
                  </>
                }
              />
            ))}
          </ul>
        </SettingsGroup>
      ) : null}
    </>
  );
}

type BlockedChangeRowProps = {
  item: BlockedSyncOperation;
  busyId: string | null;
  onRetry: (blockedId: string) => void;
  onDiscard: (blockedId: string) => void;
};

function BlockedChangeRow({ item, busyId, onRetry, onDiscard }: BlockedChangeRowProps) {
  const t = useT();
  return (
    <SettingsRow
      as="li"
      label={blockedItemLabel(item)}
      detail={
        <>
          {blockedCauseText(item.reasonCode)}
          {t("settingsAccount.blockedSuffix")}
          {formatRelativeTime(item.firstBlockedAt)}.
        </>
      }
    >
      <span className="flex shrink-0 items-center gap-1.5">
        {blockedItemRetryable(item.reasonCode) ? (
          <button
            type="button"
            className={settingsButton}
            disabled={busyId !== null}
            onClick={() => onRetry(item.blockedId)}
          >
            {busyId === item.blockedId ? t("settingsAccount.retrying") : t("settingsAccount.retry")}
          </button>
        ) : null}
        <InlineConfirm
          size="sm"
          confirmLabel={t("settingsAccount.discardChange")}
          message={t("settingsAccount.itWillNeverReachYourOther")}
          onConfirm={() => onDiscard(item.blockedId)}
          renderIdle={(arm) => (
            <button
              type="button"
              className={`${settingsButton} ${settingsButtonDanger}`}
              disabled={busyId !== null}
              onClick={arm}
            >
              {t("settingsAccount.discardEllipsis")}
            </button>
          )}
        />
      </span>
    </SettingsRow>
  );
}
