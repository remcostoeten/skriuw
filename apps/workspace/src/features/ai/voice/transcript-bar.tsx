import { t as translate } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import type { EditorView } from "prosemirror-view";
import { type KeyboardEvent, useEffect, useState } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { transcriptionRefusal } from "@/features/ai/locked-note";
import { parseAiModelSelection } from "@/features/ai/models/selection";
import type { StoredRecording } from "@/features/editor/extensions";
import { readNoteImageBlob } from "@/platform/runtime/commands";
import { Button } from "@/shared/ui/button";
import { AudioNotePanel } from "./audio-note-panel";
import { insertTranscript } from "./audio-note";
import { MAX_RECORDING_BYTES, resolveVoiceModel, selectRawVoiceModelSetting } from "./dictation";
import { openDictationSettings } from "./dictation-controller";
import { recordingToSpeechWav } from "./speech-wav";
import {
  LOCAL_SPEECH_PROVIDER_ID,
  aiTranscriptionCatalogue,
  installedSpeechModels,
  transcribeAudio,
} from "./transcription-bridge";

type Phase =
  | { kind: "working"; label: string }
  | { kind: "review" }
  | { kind: "missing-model"; label: string }
  | { kind: "failed"; message: string };

type Props = {
  store: RendererStore;
  recording: StoredRecording;
  getView: () => EditorView | null;
  getNoteId: () => string | null;
  onClose: () => void;
};

export function TranscriptBar({ store, recording, getView, getNoteId, onClose }: Props) {
  const t = useT();
  const [noteId] = useState(getNoteId);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>(() => ({
    kind: "working",
    label: translate("ai.preparing"),
  }));
  const [transcript, setTranscript] = useState("");
  const rawVoiceModel = useRendererSelector(store, selectRawVoiceModelSetting);
  const [storedModel] = useState(rawVoiceModel);

  useEffect(() => {
    let live = true;
    async function run(): Promise<void> {
      if (noteId === null) return;
      const [catalogue, installed] = await Promise.all([
        aiTranscriptionCatalogue(),
        installedSpeechModels().catch((): readonly string[] => []),
      ]);
      if (!live) return;
      const model = resolveVoiceModel(parseAiModelSelection(storedModel), catalogue);
      if (model === null) {
        setPhase({ kind: "failed", message: translate("ai.noTranscriptionModel") });
        return;
      }
      const refusal = transcriptionRefusal(store.getState(), noteId, model.providerId);
      if (refusal !== null) {
        setPhase({ kind: "failed", message: refusal });
        return;
      }
      const local = model.providerId === LOCAL_SPEECH_PROVIDER_ID;
      if (local && !installed.includes(model.modelId)) {
        setPhase({ kind: "missing-model", label: model.label });
        return;
      }
      setPhase({
        kind: "working",
        label: translate("ai.transcribingWith", { model: model.label }),
      });
      const stored = new Uint8Array(
        await readNoteImageBlob(recording.contentHash, recording.mimeType),
      );
      const audio = local ? await recordingToSpeechWav(stored) : stored;
      if (audio.byteLength > MAX_RECORDING_BYTES) {
        setPhase({ kind: "failed", message: translate("ai.recordingTooLong") });
        return;
      }
      if (!live) return;
      const result = await transcribeAudio(audio, {
        requestId: crypto.randomUUID(),
        providerId: model.providerId,
        modelId: model.modelId,
        mimeType: local ? "audio/wav" : recording.mimeType,
        language: null,
      });
      if (!live) return;
      const text = result.transcript.trim();
      if (text.length === 0) {
        setPhase({ kind: "failed", message: translate("ai.nothingInRecording") });
        return;
      }
      setTranscript(text);
      setPhase({ kind: "review" });
    }
    run().catch((reason) => {
      if (live) setPhase({ kind: "failed", message: String(reason) });
    });
    return () => {
      live = false;
    };
  }, [attempt, noteId, recording, store, storedModel]);

  function close(): void {
    onClose();
    getView()?.focus();
  }

  function insert(): void {
    const view = getView();
    const tr =
      view && getNoteId() === noteId
        ? insertTranscript(view.state, recording.refId, transcript)
        : null;
    if (!view || !tr) {
      setPhase({ kind: "failed", message: t("ai.scrollToRecording") });
      return;
    }
    view.dispatch(tr);
    close();
  }

  function retry(): void {
    if (transcript) {
      setPhase({ kind: "review" });
      return;
    }
    setPhase({ kind: "working", label: t("ai.preparing") });
    setAttempt((current) => current + 1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (phase.kind === "review") insert();
    }
  }

  return (
    <AudioNotePanel label={t("ai.transcript")} onKeyDown={onKeyDown}>
      {phase.kind === "review" && (
        <textarea
          aria-label={t("ai.transcriptToInsert")}
          className="max-h-48 min-h-24 w-full resize-y rounded-md border border-border bg-background p-2 text-[13px] text-foreground"
          value={transcript}
          onChange={(event) => setTranscript(event.target.value)}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 mr-auto min-w-0" role="status" aria-live="polite">
          {phase.kind === "working" && phase.label}
          {phase.kind === "review" && t("ai.checkTranscript")}
          {phase.kind === "missing-model" && t("ai.notDownloaded", { model: phase.label })}
          {phase.kind === "failed" && phase.message}
        </p>
        {phase.kind === "review" && (
          <Button variant="primary" onClick={insert}>
            {t("ai.insert")}
          </Button>
        )}
        {phase.kind === "missing-model" && (
          <Button
            variant="primary"
            onClick={() => {
              close();
              openDictationSettings();
            }}
          >
            {t("ai.downloadInSettings")}
          </Button>
        )}
        {phase.kind === "failed" && <Button onClick={retry}>{t("ai.retry")}</Button>}
        <Button onClick={close}>{t("common.cancel")}</Button>
      </div>
    </AudioNotePanel>
  );
}
