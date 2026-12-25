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

const usedFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Where the account is signed in, with a way to end each session. */
export function Devices() {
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
    <SettingsGroup id="devices" title="Signed-in devices">
      {error !== null && (
        <SettingsRow
          label="Devices could not be loaded"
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
            Try again
          </button>
        </SettingsRow>
      )}
      {sessions?.map((session) => (
        <SettingsRow
          key={session.token}
          label={session.current ? `${session.device} (this device)` : session.device}
          detail={`Last used ${usedFormat.format(session.lastUsedAt)}`}
        >
          {!session.current && (
            <button
              type="button"
              className={settingsButton}
              disabled={busy}
              onClick={() => void run(() => revokeSession(session.token))}
            >
              Sign out
            </button>
          )}
        </SettingsRow>
      ))}
      {others.length > 0 && (
        <SettingsRow
          label="Every other device"
          detail="They stop syncing until signed in again. Their notes stay on them."
        >
          <InlineConfirm
            className="shrink-0"
            confirmLabel="Sign out all"
            message="Sign out every other device?"
            messagePlacement="stacked"
            onConfirm={() => void run(revokeOtherSessions)}
            renderIdle={(arm) => (
              <button
                type="button"
                className={`${settingsButton} ${settingsButtonDanger}`}
                disabled={busy}
                onClick={arm}
              >
                Sign out all…
              </button>
            )}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
