import { Channel } from "@tauri-apps/api/core";
import type { AiTranscriptionModel, AiTranscriptionResult, LocalAiProgress } from "@/contracts/ai";
import { invoke, requireDesktopRuntime } from "@/platform/runtime/runtime";
import { t } from "@/shared/i18n/translate";
import { noop } from "@skriuw/shared/helpers/noop";

export const LOCAL_SPEECH_PROVIDER_ID = "local";

type Props = {
  requestId: string;
  providerId: string;
  modelId: string;
  mimeType: string;
  language: string | null;
};

export function aiTranscriptionCatalogue(): Promise<AiTranscriptionModel[]> {
  requireDesktopRuntime(t("shared.capabilityAiTranscription"));
  return invoke<AiTranscriptionModel[]>("ai_transcription_catalogue");
}

/**
 * Ships one recording to the selected provider and resolves with its
 * transcript. The audio crosses IPC as raw bytes in a staging step because
 * raw-body commands are synchronous while the provider request must run off
 * the main thread; the staged copy is consumed whatever the outcome.
 */
export async function transcribeAudio(
  audio: Uint8Array,
  call: Props,
): Promise<AiTranscriptionResult> {
  requireDesktopRuntime(t("shared.capabilityAiTranscription"));
  const stagedId = await invoke<string>("stage_transcription_audio", audio);
  return invoke<AiTranscriptionResult>("transcribe_staged_audio", {
    stagedId,
    requestId: call.requestId,
    providerId: call.providerId,
    modelId: call.modelId,
    mimeType: call.mimeType,
    language: call.language,
  });
}

export function installedSpeechModels(): Promise<string[]> {
  requireDesktopRuntime(t("shared.capabilityOnDeviceTranscription"));
  return invoke<string[]>("installed_speech_models");
}

export function deleteSpeechModel(modelId: string): Promise<void> {
  requireDesktopRuntime(t("shared.capabilityOnDeviceTranscription"));
  return invoke<void>("delete_speech_model", { modelId });
}

export async function installSpeechModel(
  modelId: string,
  onProgress: (progress: LocalAiProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  requireDesktopRuntime(t("shared.capabilityOnDeviceTranscription"));
  signal.throwIfAborted();
  const operationId = crypto.randomUUID();
  const channel = new Channel<LocalAiProgress>();
  let active = true;
  channel.onmessage = (progress) => {
    if (active && progress.operationId === operationId) {
      onProgress(progress);
    }
  };
  function abort() {
    active = false;
    void invoke<boolean>("cancel_speech_model_install", { operationId }).catch(noop);
  }
  signal.addEventListener("abort", abort, { once: true });
  try {
    await invoke<void>("install_speech_model", { operationId, modelId, onEvent: channel });
  } finally {
    active = false;
    signal.removeEventListener("abort", abort);
  }
}
