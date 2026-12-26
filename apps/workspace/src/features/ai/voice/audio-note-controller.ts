import { t } from "@/shared/i18n/translate";
import type { EditorView } from "prosemirror-view";
import type { AppCommand } from "@/commands/registry";
import type { StoredRecording } from "@/features/editor/extensions";

export type AudioNoteRequest =
  | { kind: "record" }
  | { kind: "transcribe"; recording: StoredRecording };

type Listener = {
  getView: () => EditorView | null;
  open: (request: AudioNoteRequest) => void;
};

const listeners: Listener[] = [];

export function registerAudioNoteListener(listener: Listener): () => void {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  };
}

export function requestAudioRecording(): void {
  const listener =
    listeners.find((candidate) => candidate.getView()?.hasFocus() === true) ??
    listeners[listeners.length - 1];
  listener?.open({ kind: "record" });
}

export function requestRecordingTranscription(view: EditorView, recording: StoredRecording): void {
  listeners
    .find((candidate) => candidate.getView() === view)
    ?.open({ kind: "transcribe", recording });
}

export function audioNoteCommands(): readonly AppCommand[] {
  return [
    {
      id: "record-audio",
      label: t("ai.commandRecord"),
      group: "Editor",
      keywords: ["voice memo", "recording", "microphone", "mic", "audio", "record"],
      enabled: (state, ui) => ui.route === "notes" && state.activeNoteId !== null,
      run: () => requestAudioRecording(),
    },
  ];
}
