import { t } from "@/shared/i18n/translate";
import type { AiCompletionRequest, AiTranscriptionModel } from "@/contracts/ai";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import type { BuiltInPrompt } from "@/features/ai/prompts/built-in";
import type { PromptLibraryEntry } from "@/features/ai/prompts/library";
import { parseAiModelSelection, type AiModelSelection } from "@/features/ai/models/selection";

/**
 * What happens to a transcript before it is offered for insertion. `raw`
 * inserts the provider transcript untouched; the other modes name a built-in
 * prompt from the shipped library (which a user-customised copy shadows), so
 * the wording lives in `skriuw-domain` and nowhere else.
 */
export type VoiceDictationMode = {
  id: string;
  promptId: string | null;
  /** The prompt library entry key the style runs, null for raw. */
  promptKey: string | null;
  label: string;
  description: string;
};

export const VOICE_DICTATION_MODES: readonly VoiceDictationMode[] = [
  {
    id: "raw",
    promptId: null,
    promptKey: null,
    get label() {
      return t("ai.voiceRaw");
    },
    get description() {
      return t("ai.voiceRawDescription");
    },
  },
  {
    id: "spelling",
    promptId: "spelling-transcript",
    promptKey: "built-in:spelling-transcript",
    get label() {
      return t("ai.voiceSpelling");
    },
    get description() {
      return t("ai.voiceSpellingDescription");
    },
  },
  {
    id: "clean",
    promptId: "clean-transcript",
    promptKey: "built-in:clean-transcript",
    get label() {
      return t("ai.voiceClean");
    },
    get description() {
      return t("ai.voiceCleanDescription");
    },
  },
  {
    id: "structure",
    promptId: "structure-transcript",
    promptKey: "built-in:structure-transcript",
    get label() {
      return t("ai.voiceStructure");
    },
    get description() {
      return t("ai.voiceStructureDescription");
    },
  },
  {
    id: "todo",
    promptId: "todo-transcript",
    promptKey: "built-in:todo-transcript",
    get label() {
      return t("ai.voiceTodo");
    },
    get description() {
      return t("ai.voiceTodoDescription");
    },
  },
  {
    id: "prompt",
    promptId: "prompt-transcript",
    promptKey: "built-in:prompt-transcript",
    get label() {
      return t("ai.voicePrompt");
    },
    get description() {
      return t("ai.voicePromptDescription");
    },
  },
];

export const RAW_VOICE_MODE: VoiceDictationMode = VOICE_DICTATION_MODES[0]!;

export function voiceDictationMode(id: string): VoiceDictationMode | null {
  return VOICE_DICTATION_MODES.find((mode) => mode.id === id) ?? null;
}

/**
 * The origin recorded with the reformat completion at the provider seam, so
 * run history can tell dictation cleanups from editor actions.
 */
export function voiceDictationOrigin(mode: VoiceDictationMode): string {
  return `voice:${mode.id}`;
}

/** Mirrors `MAX_AI_AUDIO_BYTES`: the smallest upload limit among adapters. */
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;
/**
 * Opus at MediaRecorder defaults is roughly 16 kB/s, so ten minutes stays an
 * order of magnitude under the byte cap while still bounding a forgotten
 * open microphone.
 */
export const MAX_RECORDING_SECONDS = 10 * 60;
export const VOICE_FORMAT_TIMEOUT_MS = 60_000;

/**
 * The containers the recorder may negotiate, most preferred first. Every
 * entry maps onto a mime type the backend contract accepts.
 */
export const RECORDER_MIME_CANDIDATES: readonly string[] = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
];

/** Strips codec parameters down to the container type the contract names. */
export function transcriptionMimeType(recorderMimeType: string): string {
  const container = recorderMimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return container.length > 0 ? container : "audio/webm";
}

export function formatRecordingClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const remainder = whole % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function selectRawVoiceModelSetting(state: { settings: WorkspaceSettings }): unknown {
  return state.settings["voiceSttModel"];
}

export function readVoiceModelSelection(settings: WorkspaceSettings): AiModelSelection | null {
  return parseAiModelSelection(settings["voiceSttModel"]);
}

export function changeVoiceModelSelection(
  settings: WorkspaceSettings,
  selection: AiModelSelection | null,
): WorkspaceSettings {
  if (selection === null) {
    if (!("voiceSttModel" in settings)) {
      return settings;
    }
    const { voiceSttModel: _removed, ...remaining } = settings;
    return remaining;
  }
  return {
    ...settings,
    voiceSttModel: { providerId: selection.providerId, modelId: selection.modelId },
  };
}

export function selectRawVoiceModeSetting(state: { settings: WorkspaceSettings }): unknown {
  return state.settings["voiceDictationMode"];
}

export function parseVoiceMode(
  stored: unknown,
  styles: readonly VoiceDictationMode[] = VOICE_DICTATION_MODES,
): VoiceDictationMode {
  const fallback = styles[0] ?? RAW_VOICE_MODE;
  if (typeof stored !== "string") {
    return fallback;
  }
  return styles.find((mode) => mode.id === stored) ?? fallback;
}

export type VoiceStyleRow = {
  mode: VoiceDictationMode;
  enabled: boolean;
  custom: boolean;
};

type StoredVoiceStyle = { id: string; enabled: boolean };

type StyleSource = Pick<PromptLibraryEntry, "key" | "name" | "origin">;

export function selectRawVoiceStylesSetting(state: { settings: WorkspaceSettings }): unknown {
  return state.settings["voiceDictationStyles"];
}

function parseStoredVoiceStyles(stored: unknown): StoredVoiceStyle[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const { id, enabled } = item as { id?: unknown; enabled?: unknown };
    return typeof id === "string" ? [{ id, enabled: enabled !== false }] : [];
  });
}

/**
 * Builds a dictation style from one of the writer's own library prompts. The
 * library key doubles as the style id, so renaming the prompt renames the style.
 */
export function customVoiceStyle(entry: StyleSource): VoiceDictationMode {
  return {
    id: entry.key,
    promptId: entry.key,
    promptKey: entry.key,
    label: entry.name,
    get description() {
      return t("ai.voiceCustomDescription");
    },
  };
}

/**
 * The styles in the writer's order. Stored ids that no longer resolve (a
 * deleted prompt) are dropped, built-in styles missing from storage are
 * appended switched on, and raw can never be switched off because it is what
 * dictation falls back to when AI is off.
 */
export function voiceStyleRows(
  stored: unknown,
  entries: readonly StyleSource[],
): readonly VoiceStyleRow[] {
  const own = new Map(
    entries.filter((entry) => entry.origin === "user").map((entry) => [entry.key, entry]),
  );
  const rows: VoiceStyleRow[] = [];
  const seen = new Set<string>();
  for (const { id, enabled } of parseStoredVoiceStyles(stored)) {
    if (seen.has(id)) {
      continue;
    }
    const builtIn = voiceDictationMode(id);
    const entry = own.get(id);
    if (builtIn !== null) {
      rows.push({
        mode: builtIn,
        enabled: enabled || builtIn.id === RAW_VOICE_MODE.id,
        custom: false,
      });
    } else if (entry !== undefined) {
      rows.push({ mode: customVoiceStyle(entry), enabled, custom: true });
    } else {
      continue;
    }
    seen.add(id);
  }
  for (const mode of VOICE_DICTATION_MODES) {
    if (!seen.has(mode.id)) {
      rows.push({ mode, enabled: true, custom: false });
    }
  }
  return rows;
}

export function enabledVoiceStyles(rows: readonly VoiceStyleRow[]): readonly VoiceDictationMode[] {
  return rows.filter((row) => row.enabled).map((row) => row.mode);
}

export function changeVoiceStyles(
  settings: WorkspaceSettings,
  rows: readonly VoiceStyleRow[],
): WorkspaceSettings {
  return {
    ...settings,
    voiceDictationStyles: rows.map((row) => ({ id: row.mode.id, enabled: row.enabled })),
  };
}

export function readVoiceModeSelection(settings: WorkspaceSettings): VoiceDictationMode {
  return parseVoiceMode(settings["voiceDictationMode"]);
}

export function changeVoiceModeSelection(
  settings: WorkspaceSettings,
  mode: VoiceDictationMode,
): WorkspaceSettings {
  return { ...settings, voiceDictationMode: mode.id };
}

/**
 * The speech-to-text model for one recording, captured by value at request
 * time. A stored selection wins only while the shipped catalogue still lists
 * it, so removing an adapter downgrades to the first shipped model instead of
 * firing requests no provider answers.
 */
export function resolveVoiceModel(
  stored: AiModelSelection | null,
  catalogue: readonly AiTranscriptionModel[],
): AiTranscriptionModel | null {
  if (stored !== null) {
    const match = catalogue.find(
      (model) => model.providerId === stored.providerId && model.modelId === stored.modelId,
    );
    if (match !== undefined) {
      return match;
    }
  }
  return catalogue[0] ?? null;
}

type VoiceFormatRequestInput = {
  mode: VoiceDictationMode;
  selection: AiModelSelection;
  prompt: Pick<BuiltInPrompt, "systemPrompt" | "parameters">;
  transcript: string;
  requestId: string;
};

/**
 * The reformat step is an ordinary completion: the transcript is the whole
 * user prompt and nothing else is added on the way to the provider.
 */
export function buildVoiceFormatRequest(input: VoiceFormatRequestInput): AiCompletionRequest {
  return {
    requestId: input.requestId,
    providerId: input.selection.providerId,
    modelId: input.selection.modelId,
    systemPrompt: input.prompt.systemPrompt,
    userPrompt: input.transcript,
    parameters: {
      maxOutputBytes: input.prompt.parameters.maxOutputBytes,
      timeoutMs: VOICE_FORMAT_TIMEOUT_MS,
      retryCount: 0,
      temperatureMillis: input.prompt.parameters.temperatureMillis,
      topPMillis: null,
    },
  };
}
