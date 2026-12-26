import { t } from "@/shared/i18n/translate";
import type { AppCommand } from "@/commands/registry";
import { hasTauriRuntime } from "@/platform/runtime/runtime";

type Props = {
  /** Whether this listener's editor currently holds the caret. */
  isFocused: () => boolean;
  open: () => void;
};

const listeners: Props[] = [];
let pending = false;
let settingsOpener: (() => void) | null = null;

export function registerDictationSettingsOpener(open: () => void): () => void {
  settingsOpener = open;
  return () => {
    if (settingsOpener === open) {
      settingsOpener = null;
    }
  };
}

export function openDictationSettings(): void {
  settingsOpener?.();
}

export function registerVoiceDictationListener(next: Props): () => void {
  listeners.push(next);
  if (pending) {
    pending = false;
    requestVoiceDictation();
  }
  return () => {
    const index = listeners.indexOf(next);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
  };
}

function activeListener(): Props | null {
  return (
    listeners.find((listener) => listener.isFocused()) ?? listeners[listeners.length - 1] ?? null
  );
}

/**
 * Opens the dictation surface over the active editor. A request made before a
 * host mounts is queued and replayed once one registers, so the first
 * invocation is not lost to a lazy chunk loading.
 */
export function requestVoiceDictation(): void {
  const listener = activeListener();
  if (listener === null) {
    pending = true;
    return;
  }
  listener.open();
}

export function voiceDictationCommands(): readonly AppCommand[] {
  if (!hasTauriRuntime()) {
    return [];
  }
  return [
    {
      id: "voice-dictate",
      label: t("ai.commandDictate"),
      group: "Editor",
      keywords: [
        "voice",
        "audio",
        "speech",
        "speech to text",
        "voice to text",
        "stt",
        "talk",
        "speak",
        "dictation",
        "microphone",
        "mic",
        "record",
        "transcribe",
        "prompt",
        "todo",
      ],
      shortcut: "dictate",
      enabled: (state, ui) => ui.route === "notes" && state.activeNoteId !== null,
      run: () => requestVoiceDictation(),
    },
  ];
}
