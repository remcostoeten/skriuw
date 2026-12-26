import { t } from "@/shared/i18n/translate";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { isNodeLocked, isNoteSealed } from "@/features/lock/lock";
import { LOCAL_SPEECH_PROVIDER_ID } from "./voice/transcription-bridge";

/**
 * @name lockedNoteAiRefusal
 * @description Why a locked note cannot be used with AI.
 *
 * @example
 * showToast({ message: lockedNoteAiRefusal() });
 */
export function lockedNoteAiRefusal(): string {
  return t("ai.lockedNote");
}

/**
 * @name isWithheldFromAi
 * @description A locked note is never sent to a model, not even while the
 * session is unlocked and its plaintext is in the store.
 *
 * @example
 * if (isWithheldFromAi(store.getState(), noteId)) {
 *   return lockedNoteAiRefusal();
 * }
 */
export function isWithheldFromAi(state: RendererState, noteId: string): boolean {
  return isNodeLocked(state, noteId) || isNoteSealed(state, noteId);
}

/**
 * @name transcriptionRefusal
 * @description Why audio spoken into a note may not go to this provider. Speech
 * for a locked note stays on the device.
 *
 * @example
 * const refusal = transcriptionRefusal(store.getState(), noteId, model.providerId);
 */
export function transcriptionRefusal(
  state: RendererState,
  noteId: string,
  providerId: string,
): string | null {
  return providerId !== LOCAL_SPEECH_PROVIDER_ID && isWithheldFromAi(state, noteId)
    ? t("ai.lockedTranscription")
    : null;
}
