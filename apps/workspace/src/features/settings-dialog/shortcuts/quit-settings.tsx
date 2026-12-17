import { useRef } from "react";
import type { MutableRefObject } from "react";
import { formatShortcut } from "@remcostoeten/use-shortcut/formatter";
import {
  DEFAULT_QUIT_HOLD_KEY,
  QUIT_ACTION_ID,
  QUIT_HOLD_MS,
  QUIT_PRESETS,
  effectiveShortcutKeys,
  findQuitHoldConflict,
  holdWorksWhileTyping,
  isDefaultBinding,
  quitHoldKeyError,
  quitComboError,
  sameCombo,
  shortcutDefinition,
} from "@/commands/bindings";
import type { ShortcutConflict, ShortcutOverrides } from "@/commands/bindings";
import { findShortcutConflict } from "@/commands/shortcut-analysis";
import {
  clearShortcutOverride,
  setQuitHold,
  setQuitShortcutEnabled,
  setShortcutOverride,
} from "@/features/settings/update-settings";
import {
  selectQuitHoldEnabled,
  selectQuitShortcutEnabled,
  selectStoredQuitHoldKey,
} from "@/features/settings/selectors";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  SegmentedControl,
  SettingsGroup,
  SettingsRow,
  settingsToggleInput,
} from "@/shared/ui/settings-controls";
import { settingsCopy } from "@/shared/ui/settings-copy";
import { ShortcutRecorder } from "@/shared/ui/shortcut-recorder";
import type { ShortcutRecorderHandle } from "@/shared/ui/shortcut-recorder";

type Props = {
  store: RendererStore;
  overrides: ShortcutOverrides;
  storedOverrides: ShortcutOverrides;
  recordingCountRef: MutableRefObject<number>;
};

type QuitChoice = (typeof QUIT_PRESETS)[number] | "custom";

const QUIT_DEFINITION = shortcutDefinition(QUIT_ACTION_ID);

function conflictMessage(conflict: ShortcutConflict): string {
  return conflict.slot === "secondary"
    ? `Already an alternate for “${conflict.label}”`
    : `Already used by “${conflict.label}”`;
}

function quitTakesOverNote(conflict: ShortcutConflict | null, combo: string): string {
  if (conflict === null) {
    return settingsCopy.shortcuts.twoOrThreeKeysHoldingCtrl;
  }
  return `“${conflict.label}” is unbound while Quit uses ${formatShortcut(combo)}.`;
}

export function QuitSettings({ store, overrides, storedOverrides, recordingCountRef }: Props) {
  const quitEnabled = useRendererSelector(store, selectQuitShortcutEnabled);
  const holdEnabled = useRendererSelector(store, selectQuitHoldEnabled);
  const holdKey = useRendererSelector(store, selectStoredQuitHoldKey);
  const quitRecorder = useRef<ShortcutRecorderHandle | null>(null);
  const quitKeys = effectiveShortcutKeys(QUIT_DEFINITION, storedOverrides);
  const preset = QUIT_PRESETS.find((candidate) => sameCombo(candidate, quitKeys));
  const quitConflict = findShortcutConflict(overrides, QUIT_ACTION_ID, quitKeys);
  const liveHoldKey = holdEnabled ? holdKey : null;
  const holdConflict = findQuitHoldConflict(overrides, holdKey);

  function applyQuitCombo(combo: string): string | null {
    const error = quitComboError(combo);
    if (error) {
      return error;
    }
    if (liveHoldKey !== null && sameCombo(liveHoldKey, combo)) {
      return settingsCopy.shortcuts.reservedForHoldToQuit;
    }
    if (sameCombo(combo, quitKeys)) {
      return null;
    }
    if (sameCombo(combo, effectiveShortcutKeys(QUIT_DEFINITION, {}))) {
      clearShortcutOverride(store, QUIT_ACTION_ID);
    } else {
      setShortcutOverride(store, QUIT_ACTION_ID, combo);
    }
    return null;
  }

  function chooseQuit(choice: QuitChoice): void {
    if (choice === "custom") {
      quitRecorder.current?.startRecording();
      return;
    }
    applyQuitCombo(choice);
  }

  function recordHoldKey(combo: string): string | null {
    const error = quitHoldKeyError(combo);
    if (error) {
      return error;
    }
    const conflict = findQuitHoldConflict(overrides, combo);
    if (conflict) {
      return conflictMessage(conflict);
    }
    setQuitHold(store, { key: combo });
    return null;
  }

  function trackRecording(recording: boolean): void {
    recordingCountRef.current += recording ? 1 : -1;
  }

  const holdSeconds = QUIT_HOLD_MS / 1000;
  const holdDetail =
    holdConflict !== null
      ? `${conflictMessage(holdConflict)}. Pick another key to turn this on.`
      : `Hold ${formatShortcut(holdKey)} for ${holdSeconds} seconds to quit. ${
          holdWorksWhileTyping(holdKey) ? "" : settingsCopy.shortcuts.holdIgnoredWhileTyping
        }`.trim();

  return (
    <SettingsGroup id="quit" title="Quit" keywords="quit exit close app hold long press">
      <SettingsRow
        label={settingsCopy.shortcuts.quitKeys}
        detail={quitTakesOverNote(quitConflict, quitKeys)}
        changed={!isDefaultBinding(QUIT_DEFINITION, storedOverrides)}
        className="items-start"
      >
        <span className="flex flex-wrap items-center justify-end gap-2.5">
          <input
            type="checkbox"
            data-directional-focus
            className={settingsToggleInput}
            checked={quitEnabled}
            aria-label={settingsCopy.shortcuts.quitWithAKeyboardShortcut}
            onChange={(event) => setQuitShortcutEnabled(store, event.currentTarget.checked)}
          />
          <SegmentedControl<QuitChoice>
            label={settingsCopy.shortcuts.quitKeys}
            value={preset ?? "custom"}
            options={[
              ...QUIT_PRESETS.map((value) => ({ value, label: formatShortcut(value) })),
              { value: "custom", label: "Custom" },
            ]}
            onChange={chooseQuit}
          />
          <ShortcutRecorder
            value={quitKeys}
            isDefault={isDefaultBinding(QUIT_DEFINITION, storedOverrides)}
            aria-label="Change shortcut for Quit"
            handleRef={(handle) => {
              quitRecorder.current = handle;
            }}
            onRecordingChange={trackRecording}
            onRecord={applyQuitCombo}
            onReset={() => clearShortcutOverride(store, QUIT_ACTION_ID)}
          />
        </span>
      </SettingsRow>
      <SettingsRow
        label={settingsCopy.shortcuts.holdToQuit}
        detail={holdDetail}
        changed={holdEnabled || !sameCombo(holdKey, DEFAULT_QUIT_HOLD_KEY)}
        className="items-start"
      >
        <span className="flex items-center gap-2.5">
          <input
            type="checkbox"
            data-directional-focus
            className={settingsToggleInput}
            checked={holdEnabled}
            disabled={!holdEnabled && holdConflict !== null}
            aria-label={settingsCopy.shortcuts.holdToQuit}
            onChange={(event) => setQuitHold(store, { enabled: event.currentTarget.checked })}
          />
          <ShortcutRecorder
            value={holdKey}
            isDefault={sameCombo(holdKey, DEFAULT_QUIT_HOLD_KEY)}
            aria-label={settingsCopy.shortcuts.holdToQuitKey}
            onRecordingChange={trackRecording}
            onRecord={recordHoldKey}
            onReset={() => setQuitHold(store, { key: DEFAULT_QUIT_HOLD_KEY })}
          />
        </span>
      </SettingsRow>
    </SettingsGroup>
  );
}
