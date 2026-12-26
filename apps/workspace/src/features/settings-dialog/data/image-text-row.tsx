import { useEffect, useState } from "react";
import {
  imageTextStatus,
  setImageTextSearch,
  type ImageTextStatusPayload,
} from "@/platform/runtime/commands";
import { SettingsRow, settingsButton, settingsRowDetail } from "@/shared/ui/settings-controls";

const REFRESH_MS = 5_000;

export function ImageTextRow() {
  const [status, setStatus] = useState<ImageTextStatusPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const enabled = status?.enabled === true;
  const pending = status?.pending ?? 0;
  const waiting = pending > 0;

  function refresh(): void {
    imageTextStatus()
      .then(setStatus)
      .catch((error) => setFailure(String(error)));
  }

  useEffect(refresh, []);

  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  function toggle(): void {
    setBusy(true);
    setFailure(null);
    setImageTextSearch(!enabled)
      .catch((error) => setFailure(String(error)))
      .finally(() => {
        setBusy(false);
        refresh();
      });
  }

  return (
    <>
      <SettingsRow
        label="Search text in images"
        detail="Finds notes by the words in their screenshots and photos. Images are read on this computer, after a one-time 12 MB model download. Latin script only. Locked notes are skipped."
      >
        <button
          type="button"
          className={settingsButton}
          disabled={busy || status === null}
          aria-busy={busy}
          onClick={toggle}
        >
          {busy ? (enabled ? "Turning off…" : "Downloading…") : enabled ? "Turn off" : "Turn on"}
        </button>
      </SettingsRow>
      {enabled && waiting && (
        <p className={settingsRowDetail} role="status">
          {pending === 1 ? "1 image left to read." : `${pending} images left to read.`}
        </p>
      )}
      {failure !== null && (
        <p className={settingsRowDetail} role="alert">
          {failure}
        </p>
      )}
    </>
  );
}
