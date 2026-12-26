import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import {
  listSessions,
  revokeOtherSessions,
  revokeSession,
  type AccountSession,
} from "@/features/auth/sessions";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonDanger,
} from "@/shared/ui/settings-controls";

const usedFormat = localDateFormat({ dateStyle: "medium" });

/** Where the account is signed in, with a way to end each session. */
export function Devices() {
  const t = useT();
  const [sessions, setSessions] = useState<readonly AccountSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setSessions(await listSessions());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(async () => undefined);
  }, []);

  const others = sessions?.filter((session) => !session.current) ?? [];
  return (
    <SettingsGroup id="devices" title={t("settingsAccount.signedInDevices")}>
      {error !== null && (
        <SettingsRow
          label={t("settingsAccount.devicesUnavailable")}
          detail={
            <span className="text-destructive" role="alert">
              {error}
            </span>
          }
        >
          <button
            type="button"
            className={settingsButton}
            disabled={busy}
            onClick={() => void run(async () => undefined)}
          >
            {t("settingsAccount.tryAgain")}
          </button>
        </SettingsRow>
      )}
      {sessions?.map((session) => (
        <SettingsRow
          key={session.token}
          label={
            session.current
              ? t("settingsAccount.thisDevice", { device: session.device })
              : session.device
          }
          detail={t("settingsAccount.lastUsed", { when: usedFormat().format(session.lastUsedAt) })}
        >
          {!session.current && (
            <button
              type="button"
              className={settingsButton}
              disabled={busy}
              onClick={() => void run(() => revokeSession(session.token))}
            >
              {t("settingsAccount.signOut")}
            </button>
          )}
        </SettingsRow>
      ))}
      {others.length > 0 && (
        <SettingsRow
          label={t("settingsAccount.everyOtherDevice")}
          detail={t("settingsAccount.everyOtherDeviceDetail")}
        >
          <InlineConfirm
            className="shrink-0"
            confirmLabel={t("settingsAccount.signOutAll")}
            message={t("settingsAccount.signOutAllConfirm")}
            messagePlacement="stacked"
            onConfirm={() => void run(revokeOtherSessions)}
            renderIdle={(arm) => (
              <button
                type="button"
                className={`${settingsButton} ${settingsButtonDanger}`}
                disabled={busy}
                onClick={arm}
              >
                {t("settingsAccount.signOutAllEllipsis")}
              </button>
            )}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
