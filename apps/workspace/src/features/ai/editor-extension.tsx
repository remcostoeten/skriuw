import { Suspense, lazy, useEffect, useState } from "react";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import type { EditorAssistantHostProps, EditorExtension } from "@/features/editor/extensions";
import { clearPendingAiAction, requestAiAction } from "./editor-actions";
import { AiOptInGate, selectAiEnabled } from "./opt-in-gate";
import {
  requestAudioRecording,
  requestRecordingTranscription,
} from "./voice/audio-note-controller";
import { AudioNoteHost } from "./voice/audio-note-host";
import { requestVoiceDictation } from "./voice/dictation-controller";

const AiEditorActionHost = lazy(async () => {
  const module = await import("./editor-action-host");
  return { default: module.AiEditorActionHost };
});

const VoiceDictationHost = lazy(async () => {
  const module = await import("./voice-dictation-host");
  return { default: module.VoiceDictationHost };
});

function AiEditorHost({
  store,
  enabled,
  selectNoteId,
  getView,
  getNoteId,
  getNoteTarget,
}: EditorAssistantHostProps) {
  // A palette request queued before the gated host chunk arrives would
  // otherwise survive an opt-out and replay when AI is switched back on.
  useEffect(() => {
    if (!enabled) {
      clearPendingAiAction();
    }
  }, [enabled]);
  return (
    <AiOptInGate store={store}>
      {(signal) => (
        <Suspense fallback={null}>
          <AiEditorActionHost
            store={store}
            signal={signal}
            selectNoteId={selectNoteId}
            getView={getView}
            getNoteId={getNoteId}
            getNoteTarget={getNoteTarget}
          />
        </Suspense>
      )}
    </AiOptInGate>
  );
}

function DictationHost({ store, enabled, getView, getNoteId }: EditorAssistantHostProps) {
  const [signal, setSignal] = useState<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSignal(controller.signal);
    return () => controller.abort();
  }, []);
  if (signal === null || !hasTauriRuntime()) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <VoiceDictationHost
        store={store}
        signal={signal}
        aiEnabled={enabled}
        getView={getView}
        getNoteId={getNoteId}
      />
    </Suspense>
  );
}

function EditorAssistantHost(props: EditorAssistantHostProps) {
  return (
    <>
      <AiEditorHost {...props} />
      <DictationHost {...props} />
      <AudioNoteHost {...props} />
    </>
  );
}

export const aiEditorExtension: EditorExtension = {
  assistant: {
    selectEnabled: selectAiEnabled,
    ask: () => requestAiAction(null),
    dictate: requestVoiceDictation,
    recordAudio: requestAudioRecording,
    transcribeRecording: requestRecordingTranscription,
    Host: EditorAssistantHost,
  },
};
