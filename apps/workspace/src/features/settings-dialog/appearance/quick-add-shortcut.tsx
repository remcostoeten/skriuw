import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import {
  configureQuickAddShortcut,
  quickAddShortcutStatus,
  type QuickAddStatus,
} from "@/platform/runtime/commands";
import {
  SettingsGroup,
  SettingsRow,
  settingsRowDetail,
  settingsTextInput,
  settingsToggleInput,
} from "@/shared/ui/settings-controls";

export function QuickAddShortcut() {
  const t = useT();
  const [status, setStatus] = useState<QuickAddStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    quickAddShortcutStatus()
      .then((loaded) => {
        if (current) setStatus(loaded);
      })
      .catch((cause) => console.warn("quick add status failed", cause));
    return () => {
      current = false;
    };
  }, []);

  function configure(enabled: boolean, accelerator: string): void {
    setError(null);
    configureQuickAddShortcut(enabled, accelerator)
      .then(setStatus)
      .catch((cause) => setError(String(cause)));
  }

  const problem = error ?? status?.problem ?? null;

  return (
    <SettingsGroup
      id="quick-add"
      title={t("settingsAppearance.quickAddTask")}
      keywords={t("settingsAppearance.quickAddKeywords")}
    >
      {status?.available === true ? (
        <>
          <SettingsRow
            as="label"
            label={t("settingsAppearance.systemShortcut")}
            detail={t("settingsAppearance.systemShortcutDetail")}
          >
            <input
              type="checkbox"
              data-directional-focus
              className={settingsToggleInput}
              checked={status.enabled}
              onChange={(event) => configure(event.currentTarget.checked, status.accelerator)}
            />
          </SettingsRow>
          <SettingsRow
            label={t("settingsAppearance.keys")}
            detail={t("settingsAppearance.keysExample")}
          >
            <input
              key={status.accelerator}
              type="text"
              aria-label={t("settingsAppearance.quickAddKeys")}
              spellCheck={false}
              autoComplete="off"
              className={settingsTextInput}
              defaultValue={status.accelerator}
              onBlur={(event) => {
                const value = event.currentTarget.value.trim();
                if (value && value !== status.accelerator) configure(status.enabled, value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </SettingsRow>
        </>
      ) : null}
      <SettingsRow
        label={t("settingsAppearance.commandLine")}
        detail={t("settingsAppearance.commandLineDetail")}
        stack
      >
        <code className={settingsRowDetail}>{status?.command ?? "skriuw --quick-add"}</code>
      </SettingsRow>
      {problem !== null ? (
        <p role="status" className="m-0 py-2 text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </SettingsGroup>
  );
}
