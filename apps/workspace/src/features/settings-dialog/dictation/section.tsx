import { useEffect, useMemo, useRef, useState } from "react";
import type { AiTranscriptionModel } from "@/contracts/ai";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { noop } from "@skriuw/shared/helpers/noop";
import { Select } from "@/shared/ui/select";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonPrimary,
  settingsSection,
  settingsToggleInput,
} from "@/shared/ui/settings-controls";
import { updateSettings } from "@/store/settings";
import { selectAiEnabled } from "@/features/ai/opt-in-gate";
import { parseAiModelSelection } from "@/features/ai/models/selection";
import {
  RAW_VOICE_MODE,
  changeVoiceModeSelection,
  changeVoiceModelSelection,
  changeVoiceStyles,
  customVoiceStyle,
  enabledVoiceStyles,
  parseVoiceMode,
  resolveVoiceModel,
  selectRawVoiceModeSetting,
  selectRawVoiceModelSetting,
  selectRawVoiceStylesSetting,
  voiceStyleRows,
  type VoiceStyleRow,
} from "@/features/ai/voice/dictation";
import { promptLibraryEntries, selectWorkspacePrompts } from "@/features/ai/prompts/library";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import {
  LOCAL_SPEECH_PROVIDER_ID,
  aiTranscriptionCatalogue,
  deleteSpeechModel,
  installSpeechModel,
  installedSpeechModels,
} from "@/features/ai/voice/transcription-bridge";

type Props = {
  store: RendererStore;
};

type Download = { modelId: string; completedBytes: number; totalBytes: number | null };

function modelKey(model: AiTranscriptionModel): string {
  return `${model.providerId}/${model.modelId}`;
}

function errorMessage(reason: unknown): string {
  if (typeof reason === "object" && reason !== null && "message" in reason) {
    return String((reason as { message: unknown }).message);
  }
  return String(reason);
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

function enabledIndex(rows: readonly VoiceStyleRow[], index: number): number | null {
  if (rows[index]?.enabled !== true) {
    return null;
  }
  return rows.slice(0, index).filter((row) => row.enabled).length + 1;
}

export function DictationSection({ store }: Props) {
  const aiEnabled = useRendererSelector(store, selectAiEnabled);
  const rawModel = useRendererSelector(store, selectRawVoiceModelSetting);
  const rawMode = useRendererSelector(store, selectRawVoiceModeSetting);
  const rawStyles = useRendererSelector(store, selectRawVoiceStylesSetting);
  const storedPrompts = useRendererSelector(store, selectWorkspacePrompts);
  const library = useMemo(() => promptLibraryEntries(storedPrompts), [storedPrompts]);
  const styleRows = useMemo(() => voiceStyleRows(rawStyles, library), [library, rawStyles]);
  const styles = useMemo(() => enabledVoiceStyles(styleRows), [styleRows]);
  const mode = useMemo(() => parseVoiceMode(rawMode, styles), [rawMode, styles]);
  const addable = library.filter(
    (entry) => entry.origin === "user" && !styleRows.some((row) => row.mode.id === entry.key),
  );
  const [adding, setAdding] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<readonly AiTranscriptionModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState<ReadonlySet<string>>(new Set());
  const [download, setDownload] = useState<Download | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    aiTranscriptionCatalogue()
      .then(setCatalogue)
      .catch((reason: unknown) => setError(errorMessage(reason)));
    installedSpeechModels()
      .then((ids) => setInstalled(new Set(ids)))
      .catch(noop);
    return () => abortRef.current?.abort();
  }, []);

  const model = useMemo(
    () =>
      catalogue === null ? null : resolveVoiceModel(parseAiModelSelection(rawModel), catalogue),
    [catalogue, rawModel],
  );
  const localModels =
    catalogue?.filter((entry) => entry.providerId === LOCAL_SPEECH_PROVIDER_ID) ?? [];

  function chooseModel(key: string): void {
    const chosen = catalogue?.find((entry) => modelKey(entry) === key);
    if (chosen === undefined) return;
    updateSettings(
      store,
      changeVoiceModelSelection(store.getState().settings, {
        providerId: chosen.providerId,
        modelId: chosen.modelId,
      }),
    );
  }

  function chooseMode(id: string): void {
    const chosen = styles.find((entry) => entry.id === id);
    if (chosen === undefined) return;
    updateSettings(store, changeVoiceModeSelection(store.getState().settings, chosen));
  }

  function saveStyles(rows: readonly VoiceStyleRow[]): void {
    updateSettings(store, changeVoiceStyles(store.getState().settings, rows));
  }

  function toggleStyle(index: number, enabled: boolean): void {
    saveStyles(styleRows.map((row, at) => (at === index ? { ...row, enabled } : row)));
  }

  function moveStyle(index: number, by: number): void {
    const target = index + by;
    if (target < 0 || target >= styleRows.length) return;
    const next = [...styleRows];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    saveStyles(next);
  }

  function removeStyle(index: number): void {
    saveStyles(styleRows.filter((_, at) => at !== index));
  }

  function addStyle(): void {
    const entry = addable.find((candidate) => candidate.key === (adding ?? addable[0]?.key));
    if (entry === undefined) return;
    saveStyles([...styleRows, { mode: customVoiceStyle(entry), enabled: true, custom: true }]);
    setAdding(null);
  }

  function startDownload(target: AiTranscriptionModel): void {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setDownload({ modelId: target.modelId, completedBytes: 0, totalBytes: null });
    installSpeechModel(
      target.modelId,
      (progress) => {
        if (progress.type === "progress") {
          setDownload({
            modelId: target.modelId,
            completedBytes: progress.completedBytes,
            totalBytes: progress.totalBytes ?? null,
          });
        }
      },
      controller.signal,
    )
      .then(() => setInstalled((current) => new Set(current).add(target.modelId)))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      })
      .finally(() => {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setDownload(null);
        }
      });
  }

  function cancelDownload(): void {
    abortRef.current?.abort();
    abortRef.current = null;
    setDownload(null);
  }

  function removeModel(target: AiTranscriptionModel): void {
    setError(null);
    deleteSpeechModel(target.modelId)
      .then(() =>
        setInstalled((current) => {
          const next = new Set(current);
          next.delete(target.modelId);
          return next;
        }),
      )
      .catch((reason: unknown) => setError(errorMessage(reason)));
  }

  function modelOptionLabel(entry: AiTranscriptionModel): string {
    if (entry.providerId !== LOCAL_SPEECH_PROVIDER_ID) {
      return `${entry.label} · ${entry.providerId}`;
    }
    return `${entry.label} · on this device${installed.has(entry.modelId) ? "" : ", not downloaded"}`;
  }

  return (
    <section aria-label="Dictation preferences" className={settingsSection}>
      <SettingsGroup
        id="dictation"
        title="Dictation"
        hint="Press Ctrl+K and search for dictate, voice or speech, or type /dictate in a note."
        keywords="voice dictation dictate speech to text stt microphone mic talk audio record transcribe whisper parakeet prompt todo"
      >
        <SettingsRow label="Transcription model" detail="Turns your recording into text.">
          {catalogue !== null && model !== null ? (
            <Select
              label="Transcription model"
              value={modelKey(model)}
              options={catalogue.map((entry) => ({
                value: modelKey(entry),
                label: modelOptionLabel(entry),
              }))}
              onChange={chooseModel}
              align="end"
            />
          ) : (
            <span className="text-xs text-theme-secondary">Loading models…</span>
          )}
        </SettingsRow>
        <SettingsRow
          label="Output style"
          detail={
            aiEnabled
              ? mode.description
              : "Turn on AI to use styles other than raw. Until then dictation inserts the raw transcript."
          }
        >
          <Select
            label="Output style"
            value={mode.id}
            options={styles.map((entry) => ({
              value: entry.id,
              label: entry.label,
            }))}
            onChange={chooseMode}
            align="end"
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        id="dictation-styles"
        title="Styles"
        hint="The styles in the dictation bar, in this order. The number before each one is its key while dictating. Edit what a style does in the prompt library."
        keywords="styles output style format order reorder hide show custom prompt add remove todo spelling cleaned structured"
      >
        {styleRows.map((row, index) => {
          const key = enabledIndex(styleRows, index);
          return (
            <SettingsRow
              key={row.mode.id}
              label={row.mode.label}
              heading={
                <span className="flex items-center gap-2">
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-border px-1 font-mono text-[10px] text-theme-secondary">
                    {key ?? "–"}
                  </span>
                  {row.mode.label}
                </span>
              }
              detail={row.mode.description}
            >
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  className={settingsButton}
                  aria-label={`Move ${row.mode.label} up`}
                  disabled={index === 0}
                  onClick={() => moveStyle(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className={settingsButton}
                  aria-label={`Move ${row.mode.label} down`}
                  disabled={index === styleRows.length - 1}
                  onClick={() => moveStyle(index, 1)}
                >
                  ↓
                </button>
                {row.custom ? (
                  <button
                    type="button"
                    className={settingsButton}
                    onClick={() => removeStyle(index)}
                  >
                    Remove
                  </button>
                ) : (
                  <input
                    type="checkbox"
                    aria-label={`Show ${row.mode.label}`}
                    className={settingsToggleInput}
                    checked={row.enabled}
                    disabled={row.mode.id === RAW_VOICE_MODE.id}
                    onChange={(event) => toggleStyle(index, event.currentTarget.checked)}
                  />
                )}
              </span>
            </SettingsRow>
          );
        })}
        <SettingsRow
          label="Add a style"
          detail={
            addable.length > 0
              ? "Turn one of your own prompts into a style. The transcript is sent as the text it works on."
              : "Write a prompt of your own in the prompt library first, then add it here."
          }
        >
          {addable.length > 0 ? (
            <span className="flex items-center gap-1.5">
              <Select
                label="Prompt"
                value={adding ?? addable[0]!.key}
                options={addable.map((entry) => ({ value: entry.key, label: entry.name }))}
                onChange={setAdding}
                align="end"
              />
              <button type="button" className={settingsButtonPrimary} onClick={addStyle}>
                Add
              </button>
            </span>
          ) : (
            <button
              type="button"
              className={settingsButton}
              onClick={() => {
                window.location.hash = appRouteHash("prompt-playground");
              }}
            >
              Open prompts
            </button>
          )}
        </SettingsRow>
      </SettingsGroup>
      {localModels.length > 0 && (
        <SettingsGroup
          id="dictation-models"
          title="On-device models"
          hint="Download a model once to transcribe free and offline. The recording never leaves this computer."
          keywords="download install remove delete offline local whisper parakeet model size disk"
        >
          {localModels.map((entry) => (
            <SettingsRow
              key={entry.modelId}
              label={entry.label}
              detail={
                download?.modelId === entry.modelId
                  ? download.totalBytes === null
                    ? "Starting the download…"
                    : `Downloading ${megabytes(download.completedBytes)} of ${megabytes(download.totalBytes)}`
                  : installed.has(entry.modelId)
                    ? "Downloaded"
                    : "Not downloaded"
              }
            >
              {download?.modelId === entry.modelId ? (
                <button type="button" className={settingsButton} onClick={cancelDownload}>
                  Cancel
                </button>
              ) : installed.has(entry.modelId) ? (
                <button type="button" className={settingsButton} onClick={() => removeModel(entry)}>
                  Remove
                </button>
              ) : (
                <button
                  type="button"
                  className={settingsButtonPrimary}
                  disabled={download !== null}
                  onClick={() => startDownload(entry)}
                >
                  Download
                </button>
              )}
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
      {error !== null && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
