import type { EditorView } from "prosemirror-view";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { isWithheldFromAi } from "@/features/ai/locked-note";
import { insertAttachments } from "@/features/editor/media";
import { Button } from "@/shared/ui/button";
import { AudioNotePanel } from "./audio-note-panel";
import { recordingFileName } from "./audio-note";
import { formatRecordingClock } from "./dictation";
import { useVoiceRecorder, type VoiceRecording } from "./use-recorder";

const LOCKED_RECORDING_REFUSAL =
  "Locked notes can’t hold recordings, because attached audio is not encrypted.";

type Props = {
  store: RendererStore;
  getView: () => EditorView | null;
  getNoteId: () => string | null;
  onClose: () => void;
};

export function RecordBar({ store, getView, getNoteId, onClose }: Props) {
  const [noteId] = useState(getNoteId);
  const locked = useRendererSelector(
    store,
    (state) => noteId !== null && isWithheldFromAi(state, noteId),
  );
  const [held, setHeld] = useState<VoiceRecording | null>(null);
  const addedRef = useRef(false);
  const recorder = useVoiceRecorder((recording) => add(recording));
  const { start, discard } = recorder;

  useEffect(() => {
    if (noteId !== null && !isWithheldFromAi(store.getState(), noteId)) void start();
  }, [noteId, start, store]);

  function close(): void {
    discard();
    onClose();
    getView()?.focus();
  }

  function add(recording: VoiceRecording): void {
    const view = getView();
    if (view === null || noteId === null || getNoteId() !== noteId) {
      setHeld(recording);
      return;
    }
    if (addedRef.current || isWithheldFromAi(store.getState(), noteId)) return;
    addedRef.current = true;
    const name = recordingFileName(new Date(), recording.mimeType);
    const file = new File([new Uint8Array(recording.audio)], name, { type: recording.mimeType });
    insertAttachments(store, view, noteId, [file], null);
    close();
  }

  function stop(): void {
    void recorder.stop()?.then(add);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.target instanceof HTMLButtonElement || !recorder.state.recording) return;
    if (event.key === " ") {
      event.preventDefault();
      recorder.togglePause();
    } else if (event.key === "Enter") {
      event.preventDefault();
      stop();
    }
  }

  const { recording, paused, seconds, error } = recorder.state;

  return (
    <AudioNotePanel label="Audio recording" onKeyDown={onKeyDown}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 mr-auto min-w-0" role="status" aria-live="polite">
          {locked
            ? LOCKED_RECORDING_REFUSAL
            : (error ??
              (held
                ? "Open the note you recorded in, then add the recording."
                : paused
                  ? "Paused"
                  : recording
                    ? "Recording"
                    : "Getting the microphone ready…"))}
        </p>
        {recording && (
          <>
            <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
              {formatRecordingClock(seconds)}
            </span>
            <Button onClick={recorder.togglePause}>{paused ? "Resume" : "Pause"}</Button>
            <Button variant="primary" onClick={stop}>
              Add to note
            </Button>
          </>
        )}
        {held && (
          <Button variant="primary" onClick={() => add(held)}>
            Add to note
          </Button>
        )}
        <Button onClick={close}>{locked || error ? "Close" : "Discard"}</Button>
      </div>
    </AudioNotePanel>
  );
}
