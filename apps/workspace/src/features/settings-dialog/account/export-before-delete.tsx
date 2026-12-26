import { useT } from "@/shared/i18n/use-t";
import { useState } from "react";
import { accountLifecycle } from "@/features/auth/account-lifecycle";
import { exportWorkspaceArchive, pickDirectory } from "@/platform/runtime/commands";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { SettingsRow, settingsButton, settingsRowDescription } from "@/shared/ui/settings-controls";

type Props = {
  disabled: boolean;
};

/** A copy of the open workspace, offered where the account is about to be erased. */
export function ExportBeforeDelete({ disabled }: Props) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const browser = isBrowserRuntime();

  async function exportCopy() {
    setBusy(true);
    setSaved(null);
    setError(null);
    try {
      // The app's own export folder is erased with the account, so desktop asks for another.
      const targetDir = browser
        ? null
        : await pickDirectory(t("settingsAccount.saveCopyBeforeDelete"));
      if (!browser && targetDir === null) return;
      await accountLifecycle().flushPendingWork();
      const report = await exportWorkspaceArchive(targetDir ?? undefined);
      setSaved(
        targetDir === null
          ? t("settingsAccount.downloadedFile", { fileName: report.fileName })
          : t("settingsAccount.savedFile", { fileName: report.fileName, targetDir }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsRow
      label={t("settingsAccount.exportACopyFirst")}
      detail={
        browser
          ? t("settingsAccount.downloadsNotesAndSettingsWithout")
          : t("settingsAccount.savesTheOpenWorkspaceToAFolder")
      }
      notes={
        error ? (
          <span className="text-[11px] text-destructive" role="alert">
            {error}
          </span>
        ) : saved ? (
          <span className={settingsRowDescription} role="status">
            {saved}
          </span>
        ) : null
      }
    >
      <button
        type="button"
        className={settingsButton}
        disabled={disabled || busy}
        aria-busy={busy}
        onClick={() => void exportCopy()}
      >
        {busy ? t("settingsAccount.exporting") : t("settingsAccount.export")}
      </button>
    </SettingsRow>
  );
}
