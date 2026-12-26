import { useEffect, useRef, useState } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useCloudSession } from "@/features/auth/cloud-session";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { CopyIcon, ExternalLinkIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { Dialog, useDialogClose } from "@/shared/ui/dialog";
import {
  SegmentedControl,
  SettingToggle,
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonDanger,
  settingsButtonPrimary,
  settingsFieldFocus,
} from "@/shared/ui/settings-controls";
import { showToast } from "@/shared/ui/toast";
import { startLiveSharePublisher } from "./live-shares";
import { registerNoteShareDialog } from "./share-dialog-controller";
import { publishNoteShare, revokeNoteShare, setNoteShareExpiry, type NoteShare } from "./share-api";
import { SHARE_EXPIRY_OPTIONS, shareExpiresAt, type ShareExpiryChoice } from "./share-expiry";
import { shareableNote } from "./share-content";
import { sendWithShareImages } from "./share-images";
import {
  clearNoteShares,
  forgetNoteShare,
  loadNoteShares,
  noteSharesState,
  rememberNoteShare,
  useNoteShares,
} from "./share-registry";
import { startTrashedShareRevoker } from "./trashed-shares";
import { localDateFormat } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

type HostProps = {
  store: RendererStore;
  onRequestSignIn: () => void;
};

const updatedFormat = localDateFormat({
  dateStyle: "medium",
  timeStyle: "short",
});

/**
 * Owns public note links for the signed-in account: loads the account's
 * shares, keeps live ones current, stops sharing notes moved to the trash,
 * and mounts the share dialog on request.
 */
export function NoteShareHost({ store, onRequestSignIn }: HostProps) {
  const t = useT();
  const { user } = useCloudSession();
  const userId = user?.id ?? null;
  const [noteId, setNoteId] = useState<string | null>(null);

  useEffect(() => registerNoteShareDialog(setNoteId), []);

  useEffect(() => {
    if (userId === null) {
      clearNoteShares();
      return;
    }
    void loadNoteShares();
    const stopRevoker = startTrashedShareRevoker(store, { accountId: userId });
    const stopPublisher = startLiveSharePublisher(store);
    return () => {
      stopPublisher();
      stopRevoker();
    };
  }, [store, userId]);

  return (
    <Dialog
      open={noteId !== null}
      onOpenChange={(open) => !open && setNoteId(null)}
      title={t("sharing.shareNote")}
      className="mx-auto mb-auto mt-[14dvh] w-[calc(100vw-1.5rem)] max-w-[620px]"
    >
      {noteId !== null && (
        <ShareBody
          store={store}
          noteId={noteId}
          signedIn={userId !== null}
          onRequestSignIn={onRequestSignIn}
        />
      )}
    </Dialog>
  );
}

type BodyProps = {
  store: RendererStore;
  noteId: string;
  signedIn: boolean;
  onRequestSignIn: () => void;
};

const ledgerBody = "px-5 pb-1.5";

function ShareBody({ store, noteId, signedIn, onRequestSignIn }: BodyProps) {
  const t = useT();
  const closeDialog = useDialogClose();
  const shares = useNoteShares();

  if (!signedIn) {
    return (
      <div className={ledgerBody}>
        <SettingsGroup id="link" title={t("sharing.publicLink")}>
          <SettingsRow label={t("sharing.signInRow")} detail={t("sharing.signInDescription")}>
            <button
              type="button"
              className={cn(settingsButton, settingsButtonPrimary)}
              onClick={() => {
                closeDialog();
                onRequestSignIn();
              }}
            >
              {t("sharing.signIn")}
            </button>
          </SettingsRow>
        </SettingsGroup>
      </div>
    );
  }

  const note = shareableNote(store.getState(), noteId);
  if (!note.ok) {
    return (
      <div className={ledgerBody}>
        <SettingsGroup id="link" title={t("sharing.publicLink")}>
          <SettingsRow label={t("sharing.cannotShare")} detail={note.reason} />
        </SettingsGroup>
      </div>
    );
  }
  if (shares.status === "failed") {
    return (
      <div className={ledgerBody}>
        <SettingsGroup
          id="link"
          title={t("sharing.publicLink")}
          hint={<NoteTitle title={note.title} />}
        >
          <SettingsRow
            label={t("sharing.loadFailedRow")}
            detail={
              <span className="text-destructive" role="alert">
                {shares.message}
              </span>
            }
          >
            <button type="button" className={settingsButton} onClick={() => void loadNoteShares()}>
              {t("sharing.tryAgain")}
            </button>
          </SettingsRow>
        </SettingsGroup>
      </div>
    );
  }
  if (shares.status !== "ready") {
    return (
      <div className={ledgerBody}>
        <SettingsGroup
          id="link"
          title={t("sharing.publicLink")}
          hint={<NoteTitle title={note.title} />}
        >
          <SettingsRow label={t("sharing.checking")} />
        </SettingsGroup>
      </div>
    );
  }
  const share = shares.shares.get(noteId);
  return (
    <div className={ledgerBody}>
      {share ? (
        <SharedState store={store} noteId={noteId} title={note.title} share={share} />
      ) : (
        <UnsharedState store={store} noteId={noteId} title={note.title} />
      )}
    </div>
  );
}

type StateProps = {
  store: RendererStore;
  noteId: string;
  title: string;
};

function useShareAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (busy) return;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    const active = document.activeElement;
    if (trigger?.isConnected && (active === null || active === document.body)) trigger.focus();
  }, [busy]);

  async function run(action: () => Promise<void>) {
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("sharing.sharingFailed"));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function useReclaimedFocus<TElement extends HTMLElement>() {
  const ref = useRef<TElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) ref.current?.focus();
  }, []);
  return ref;
}

async function publishCurrent(
  store: RendererStore,
  noteId: string,
  live: boolean,
  expiresAt?: number | null,
) {
  const note = shareableNote(store.getState(), noteId);
  if (!note.ok) throw new Error(note.reason);
  const shares = noteSharesState();
  const existing = shares.status === "ready" ? shares.shares.get(noteId) : undefined;
  rememberNoteShare(
    await sendWithShareImages(note.images, new Set(existing?.imageIds), (images) =>
      publishNoteShare({
        noteId,
        title: note.title,
        markdown: note.markdown,
        live,
        images,
        ...(expiresAt ? { expiresAt } : {}),
      }),
    ),
  );
}

function expiryDetail(expiresAt: number | null | undefined): string {
  if (!expiresAt) return t("sharing.staysUp");
  const when = updatedFormat().format(new Date(expiresAt * 1_000));
  return expiresAt * 1_000 <= Date.now()
    ? t("sharing.expired", { when })
    : t("sharing.stopsWorking", { when });
}

type TitleProps = {
  title: string;
};

function NoteTitle({ title }: TitleProps) {
  return <span className="line-clamp-2 [overflow-wrap:anywhere]">{title}</span>;
}

type ErrorProps = {
  message: string | null;
};

function ShareError({ message }: ErrorProps) {
  if (message === null) return null;
  return (
    <span className="text-xs leading-[1.5] font-normal text-destructive" role="alert">
      {message}
    </span>
  );
}

function PrivacyGroup() {
  const t = useT();
  return (
    <SettingsGroup id="privacy" title={t("sharing.privacy")}>
      <SettingsRow
        label={t("sharing.readableOnServer")}
        detail={t("sharing.readableDescription")}
      />
      <SettingsRow label={t("sharing.leftOut")} detail={t("sharing.leftOutDescription")} />
    </SettingsGroup>
  );
}

function UnsharedState({ store, noteId, title }: StateProps) {
  const t = useT();
  const [live, setLive] = useState(true);
  const [expiry, setExpiry] = useState<ShareExpiryChoice>("never");
  const { busy, error, run } = useShareAction();
  const groupRef = useReclaimedFocus<HTMLDivElement>();
  return (
    <>
      <div ref={groupRef} tabIndex={-1} className="outline-none">
        <SettingsGroup id="link" title={t("sharing.publicLink")} hint={<NoteTitle title={title} />}>
          <SettingsRow
            label={t("sharing.notShared")}
            detail={t("sharing.anyoneCanRead")}
            notes={<ShareError message={error} />}
          >
            <button
              type="button"
              className={cn(settingsButton, settingsButtonPrimary)}
              disabled={busy}
              onClick={() =>
                void run(() =>
                  publishCurrent(store, noteId, live, shareExpiresAt(expiry, Date.now())),
                )
              }
            >
              {busy ? t("sharing.creating") : t("sharing.createLink")}
            </button>
          </SettingsRow>
          <SettingToggle
            label={t("sharing.keepUpToDate")}
            detail={t("sharing.keepUpToDateDescription")}
            checked={live}
            onChange={setLive}
          />
          <SettingsRow label={t("sharing.expires")}>
            <SegmentedControl
              label={t("sharing.expires")}
              value={expiry}
              options={SHARE_EXPIRY_OPTIONS}
              onChange={setExpiry}
            />
          </SettingsRow>
        </SettingsGroup>
      </div>
      <PrivacyGroup />
    </>
  );
}

type SharedStateProps = StateProps & {
  share: NoteShare;
};

function SharedState({ store, noteId, title, share }: SharedStateProps) {
  const t = useT();
  const { busy, error, run } = useShareAction();
  const copyRef = useReclaimedFocus<HTMLButtonElement>();

  function copyLink() {
    navigator.clipboard
      ?.writeText(share.url)
      .then(() => showToast({ message: t("sharing.linkCopied") }))
      .catch(() => showToast({ message: t("sharing.copyFailed") }));
  }

  return (
    <>
      <SettingsGroup id="link" title={t("sharing.publicLink")} hint={<NoteTitle title={title} />}>
        <SettingsRow label={t("sharing.publicLink")} hideLabel className="gap-2">
          <input
            readOnly
            value={share.url}
            aria-label={t("sharing.publicLink")}
            onFocus={(event) => event.target.select()}
            className={cn(
              "min-h-[30px] min-w-0 flex-1 rounded-[7px] border border-border bg-background px-2.5 py-[5px] font-mono text-[11.5px] text-foreground",
              settingsFieldFocus,
            )}
          />
          <button
            ref={copyRef}
            type="button"
            className={settingsButton}
            onClick={copyLink}
            aria-label={t("sharing.copyLink")}
          >
            <CopyIcon size={13} aria-hidden="true" />
            {t("sharing.copy")}
          </button>
          <button
            type="button"
            className={cn(settingsButton, "w-[30px] justify-center px-0")}
            onClick={() => void openExternalUrl(share.url)}
            aria-label={t("sharing.openLink")}
            title={t("sharing.openLink")}
          >
            <ExternalLinkIcon size={13} aria-hidden="true" />
          </button>
        </SettingsRow>
        <SettingToggle
          label={t("sharing.keepUpToDate")}
          detail={t("sharing.keepUpToDateDescription")}
          checked={share.live}
          disabled={busy}
          onChange={(live) => void run(() => publishCurrent(store, noteId, live))}
        />
        <SettingsRow label={t("sharing.expires")} detail={expiryDetail(share.expiresAt)}>
          {SHARE_EXPIRY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={settingsButton}
              disabled={busy || (option.days === null && !share.expiresAt)}
              onClick={() =>
                void run(async () => {
                  const expiresAt = shareExpiresAt(option.value, Date.now());
                  rememberNoteShare(await setNoteShareExpiry(share.id, expiresAt));
                })
              }
            >
              {option.label}
            </button>
          ))}
        </SettingsRow>
        <SettingsRow
          label={t("sharing.lastPublished")}
          detail={updatedFormat().format(new Date(share.updatedAt * 1_000))}
          notes={<ShareError message={error} />}
        >
          {!share.live && (
            <button
              type="button"
              className={cn(settingsButton, settingsButtonPrimary)}
              disabled={busy}
              onClick={() => void run(() => publishCurrent(store, noteId, false))}
            >
              {busy ? t("sharing.publishing") : t("sharing.updateCopy")}
            </button>
          )}
        </SettingsRow>
      </SettingsGroup>
      <PrivacyGroup />
      <SettingsGroup id="stop" title={t("sharing.stopSharing")} tone="danger">
        <SettingsRow label={t("sharing.removeLink")} detail={t("sharing.removeLinkDescription")}>
          <button
            type="button"
            className={cn(settingsButton, settingsButtonDanger)}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await revokeNoteShare(share.id);
                forgetNoteShare(noteId);
              })
            }
          >
            {t("sharing.stopSharing")}
          </button>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
