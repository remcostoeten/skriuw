import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import {
  imageTextStatus,
  setImageTextSearch,
  type ImageTextStatusPayload,
} from "@/platform/runtime/commands";
import { SettingsRow, settingsButton, settingsRowDetail } from "@/shared/ui/settings-controls";

const REFRESH_MS = 5_000;

export function ImageTextRow() {
  const t = useT();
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
        label={t("settingsData.searchImageText")}
        detail={t("settingsData.searchImageTextDetail")}
      >
        <button
          type="button"
          className={settingsButton}
          disabled={busy || status === null}
          aria-busy={busy}
          onClick={toggle}
        >
          {busy
            ? enabled
              ? t("settingsData.turningOff")
              : t("settingsData.downloading")
            : enabled
              ? t("settingsData.turnOff")
              : t("settingsData.turnOn")}
        </button>
      </SettingsRow>
      {enabled && waiting && (
        <p className={settingsRowDetail} role="status">
          {pending === 1
            ? t("settingsData.oneImageLeft")
            : t("settingsData.imagesLeft", { pending })}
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
