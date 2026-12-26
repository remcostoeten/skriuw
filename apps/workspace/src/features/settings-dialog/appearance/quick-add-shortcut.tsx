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
    <SettingsGroup id="quick-add" title="Quick add task" keywords="global shortcut hotkey capture">
      {status?.available === true ? (
        <>
          <SettingsRow
            as="label"
            label="System wide shortcut"
            detail="Opens a small window for a new task without bringing Skriuw forward."
          >
            <input
              type="checkbox"
              data-directional-focus
              className={settingsToggleInput}
              checked={status.enabled}
              onChange={(event) => configure(event.currentTarget.checked, status.accelerator)}
            />
          </SettingsRow>
          <SettingsRow label="Keys" detail="For example CommandOrControl+Alt+T.">
            <input
              key={status.accelerator}
              type="text"
              aria-label="Quick add keys"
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
        label="Command line"
        detail="Run this from your own system shortcut. Add the title after it to skip the window."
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
