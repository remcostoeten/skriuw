import { t as translate } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EditorView } from "prosemirror-view";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { AiCompletionRequest, AiTranscriptionModel } from "@/contracts/ai";
import { cn } from "@skriuw/shared/helpers/cn";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { updateSettings } from "@/store/settings";
import { replaceRangeTransaction } from "@/features/ai/actions/apply";
import {
  isWithheldFromAi,
  lockedNoteAiRefusal,
  transcriptionRefusal,
} from "@/features/ai/locked-note";
import { openDictationSettings, registerVoiceDictationListener } from "./dictation-controller";
import {
  LOCAL_SPEECH_PROVIDER_ID,
  aiTranscriptionCatalogue,
  installedSpeechModels,
  transcribeAudio,
} from "./transcription-bridge";
import { recordingToSpeechWav } from "./speech-wav";
import { startAiCompletion, type AiCompletionHandle } from "@/features/ai/completion/bridge";
import { createAiCompletionConsumer } from "@/features/ai/completion/consumer";
import { promptLibraryEntries, selectWorkspacePrompts } from "@/features/ai/prompts/library";
import { parseAiModelSelection, selectRawAiModelSetting } from "@/features/ai/models/selection";
import { useVoiceRecorder, type VoiceRecording } from "./use-recorder";
import {
  RAW_VOICE_MODE,
  buildVoiceFormatRequest,
  changeVoiceModeSelection,
  formatRecordingClock,
  parseVoiceMode,
  resolveVoiceModel,
  selectRawVoiceModeSetting,
  selectRawVoiceModelSetting,
  selectRawVoiceStylesSetting,
  enabledVoiceStyles,
  voiceStyleRows,
  voiceDictationOrigin,
  type VoiceDictationMode,
} from "./dictation";

type VoiceDictationHostProps = {
  store: RendererStore;
  signal: AbortSignal;
  aiEnabled: boolean;
  getView: () => EditorView | null;
  getNoteId: () => string | null;
};

type Session = { id: number; noteId: string; from: number; to: number };

export function VoiceDictationHost(props: VoiceDictationHostProps) {
  const { getView, getNoteId } = props;
  const [session, setSession] = useState<Session | null>(null);

  useEffect(
    () =>
      registerVoiceDictationListener({
        isFocused: () => getView()?.hasFocus() === true,
        open: () => {
          const view = getView();
          const noteId = getNoteId();
          if (view === null || noteId === null) {
            return;
          }
          const { from, to } = view.state.selection;
          setSession((current) => ({ id: (current?.id ?? 0) + 1, noteId, from, to }));
        },
      }),
    [getNoteId, getView],
  );

  if (session === null) {
    return null;
  }
  return (
    <DictationBar key={session.id} {...props} session={session} onClose={() => setSession(null)} />
  );
}

type Phase =
  | { kind: "loading" }
  | { kind: "missing-model"; label: string }
  | { kind: "recording" }
  | { kind: "transcribing" }
  | { kind: "writing"; label: string; preview: string }
  | { kind: "inserted"; label: string | null }
  | { kind: "failed"; message: string };

type Inserted = { from: number; to: number; doc: ProseMirrorNode };

type BarProps = VoiceDictationHostProps & { session: Session; onClose: () => void };

const REFINE_PROMPT_KEY = "built-in:custom";

function errorMessage(reason: unknown): string {
  if (typeof reason === "object" && reason !== null && "message" in reason) {
    return String((reason as { message: unknown }).message);
  }
  return String(reason);
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

function DictationBar({
  store,
  signal,
  aiEnabled: aiSettingEnabled,
  getView,
  getNoteId,
  session,
  onClose,
}: BarProps) {
  const t = useT();
  const locked = useRendererSelector(store, (state) => isWithheldFromAi(state, session.noteId));
  const aiEnabled = aiSettingEnabled && !locked;
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [voiceModel, setVoiceModel] = useState<AiTranscriptionModel | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [versions, setVersions] = useState<readonly string[]>([]);
  const [versionIndex, setVersionIndex] = useState(0);
  const barRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const refineRef = useRef<HTMLInputElement | null>(null);
  const transcriptRef = useRef<string | null>(null);
  const styledRef = useRef(new Map<string, string>());
  const insertedRef = useRef<Inserted | null>(null);
  const handleRef = useRef<AiCompletionHandle | null>(null);
  const consumerRef = useRef<{ dispose: () => void } | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const lastRecordingRef = useRef<VoiceRecording | null>(null);

  const storedPrompts = useRendererSelector(store, selectWorkspacePrompts);
  const rawCompletionModel = useRendererSelector(store, selectRawAiModelSetting);
  const completionModel = useMemo(
    () => parseAiModelSelection(rawCompletionModel),
    [rawCompletionModel],
  );
  const rawVoiceModel = useRendererSelector(store, selectRawVoiceModelSetting);
  const rawVoiceModelRef = useRef(rawVoiceModel);
  const rawVoiceMode = useRendererSelector(store, selectRawVoiceModeSetting);
  const rawStyles = useRendererSelector(store, selectRawVoiceStylesSetting);
  const library = useMemo(() => promptLibraryEntries(storedPrompts), [storedPrompts]);
  const styles = useMemo(
    () => enabledVoiceStyles(voiceStyleRows(rawStyles, library)),
    [library, rawStyles],
  );
  const storedMode = useMemo(() => parseVoiceMode(rawVoiceMode, styles), [rawVoiceMode, styles]);
  const mode = aiEnabled ? storedMode : RAW_VOICE_MODE;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const canUseAi = aiEnabled && completionModel !== null;

  const recorder = useVoiceRecorder((recording) => {
    void transcribe(recording);
  });
  const { start, discard } = recorder;

  useEffect(() => {
    let live = true;
    Promise.all([
      aiTranscriptionCatalogue(),
      installedSpeechModels().catch((): readonly string[] => []),
    ])
      .then(([catalogue, installed]) => {
        if (!live) {
          return;
        }
        const model = resolveVoiceModel(parseAiModelSelection(rawVoiceModelRef.current), catalogue);
        if (model === null) {
          setPhase({ kind: "failed", message: translate("ai.noTranscriptionModel") });
          return;
        }
        setVoiceModel(model);
        const refusal = transcriptionRefusal(store.getState(), session.noteId, model.providerId);
        if (refusal !== null) {
          setPhase({ kind: "failed", message: refusal });
          return;
        }
        if (model.providerId === LOCAL_SPEECH_PROVIDER_ID && !installed.includes(model.modelId)) {
          setPhase({ kind: "missing-model", label: model.label });
          return;
        }
        setPhase({ kind: "recording" });
        void start();
      })
      .catch((reason: unknown) => {
        if (live) {
          setPhase({ kind: "failed", message: errorMessage(reason) });
        }
      });
    return () => {
      live = false;
    };
  }, [session.noteId, start, store]);

  useEffect(() => {
    barRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (phase.kind === "inserted" || phase.kind === "failed" || phase.kind === "missing-model") {
      barRef.current?.focus({ preventScroll: true });
    }
  }, [phase.kind]);

  useEffect(
    () => () => {
      consumerRef.current?.dispose();
      handleRef.current?.dispose();
    },
    [],
  );

  useLayoutEffect(() => {
    function reposition() {
      const view = getView();
      if (view === null) {
        return;
      }
      const anchor = insertedRef.current?.to ?? session.to;
      const at = Math.min(anchor, view.state.doc.content.size);
      let coords: { bottom: number; left: number };
      try {
        coords = view.coordsAtPos(at);
      } catch {
        return;
      }
      const bar = frameRef.current;
      if (bar === null) {
        return;
      }
      const editor = view.dom.getBoundingClientRect();
      const width = Math.min(600, editor.width);
      const left = Math.max(editor.left, Math.min(coords.left - 24, editor.right - width));
      bar.style.width = `${width}px`;
      bar.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(coords.bottom + 8)}px, 0)`;
      bar.style.visibility = "visible";
    }
    reposition();
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [getView, session.to, phase.kind]);

  function close(): void {
    discard();
    activeRequestIdRef.current = null;
    consumerRef.current?.dispose();
    handleRef.current?.dispose();
    onClose();
    getView()?.focus();
  }

  const keysRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keysRef.current = handleKey;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      keysRef.current(event);
    }
    function onPointer(event: PointerEvent) {
      if (!barRef.current?.contains(event.target as Node)) {
        if (phaseRef.current === "inserted" || phaseRef.current === "failed") {
          closeRef.current();
        }
      }
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  const phaseRef = useRef(phase.kind);
  phaseRef.current = phase.kind;
  const closeRef = useRef(close);
  closeRef.current = close;

  function consume(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
  }

  function handleKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const inField = isTextField(event.target);
    const onButton = event.target instanceof HTMLButtonElement;
    if (event.key === "Escape") {
      consume(event);
      if (inField && instruction.length > 0) {
        setInstruction("");
        barRef.current?.focus({ preventScroll: true });
        return;
      }
      close();
      return;
    }
    if (inField) {
      return;
    }
    if (phase.kind === "recording") {
      if (event.key === " " && !onButton) {
        consume(event);
        recorder.togglePause();
        return;
      }
      if (event.key === "Enter" && !onButton) {
        consume(event);
        stopAndTranscribe();
        return;
      }
    }
    if (phase.kind === "inserted") {
      if (event.key === "Enter" && !onButton) {
        consume(event);
        close();
        return;
      }
      if (event.key === "Backspace") {
        consume(event);
        undoInsert();
        return;
      }
      if (event.key === "[" || event.key === "]") {
        consume(event);
        showVersion(versionIndex + (event.key === "[" ? -1 : 1));
        return;
      }
      if (canUseAi && event.key.length === 1 && !/[0-9 ]/.test(event.key)) {
        refineRef.current?.focus();
        return;
      }
    }
    if ((phase.kind === "recording" || phase.kind === "inserted") && /^[1-9]$/.test(event.key)) {
      const candidate = styles[Number(event.key) - 1];
      if (candidate !== undefined && (aiEnabled || candidate.promptId === null)) {
        consume(event);
        chooseMode(candidate);
      }
    }
  }

  function promptEntry(key: string) {
    return library.find((entry) => entry.key === key) ?? null;
  }

  async function transcribe(recording: VoiceRecording): Promise<void> {
    lastRecordingRef.current = recording;
    if (voiceModel === null) {
      return;
    }
    const refusal = transcriptionRefusal(store.getState(), session.noteId, voiceModel.providerId);
    if (refusal !== null) {
      setPhase({ kind: "failed", message: refusal });
      return;
    }
    setPhase({ kind: "transcribing" });
    const requestId = crypto.randomUUID();
    activeRequestIdRef.current = requestId;
    try {
      const local = voiceModel.providerId === LOCAL_SPEECH_PROVIDER_ID;
      const audio = local ? await recordingToSpeechWav(recording.audio) : recording.audio;
      const result = await transcribeAudio(audio, {
        requestId,
        providerId: voiceModel.providerId,
        modelId: voiceModel.modelId,
        mimeType: local ? "audio/wav" : recording.mimeType,
        language: null,
      });
      if (activeRequestIdRef.current !== requestId) {
        return;
      }
      const transcript = result.transcript.trim();
      if (transcript.length === 0) {
        setPhase({ kind: "failed", message: t("ai.nothingHeard") });
        return;
      }
      transcriptRef.current = transcript;
      styledRef.current.set(RAW_VOICE_MODE.id, transcript);
      applyStyle(modeRef.current);
    } catch (reason) {
      if (activeRequestIdRef.current === requestId) {
        setPhase({ kind: "failed", message: errorMessage(reason) });
      }
    }
  }

  function stream(
    request: AiCompletionRequest,
    origin: string,
    label: string,
    onDone: (text: string) => void,
    onFail: (message: string) => void,
  ): void {
    consumerRef.current?.dispose();
    handleRef.current?.dispose();
    handleRef.current = null;
    setNotice(null);
    activeRequestIdRef.current = request.requestId;
    let preview = "";
    setPhase({ kind: "writing", label, preview: "" });

    const consumer = createAiCompletionConsumer(request.requestId, {
      onDelta: (text) => {
        preview += text;
        setPhase((current) => (current.kind === "writing" ? { ...current, preview } : current));
      },
      onTerminal: (event) => {
        handleRef.current = null;
        if (activeRequestIdRef.current !== request.requestId) {
          return;
        }
        const done = preview.trim();
        if (event.type === "done" && done.length > 0) {
          onDone(done);
          return;
        }
        onFail(
          event.type === "provider_error"
            ? event.error.message
            : event.type === "timeout"
              ? t("ai.modelNoResponse")
              : t("ai.modelReturnedNothing"),
        );
      },
    });
    consumerRef.current = consumer;

    void startAiCompletion(request, origin, (event) => consumer.accept(event), signal)
      .then((handle) => {
        if (activeRequestIdRef.current !== request.requestId) {
          handle.dispose();
          return;
        }
        handleRef.current = handle;
      })
      .catch((reason: unknown) => {
        if (activeRequestIdRef.current !== request.requestId) {
          return;
        }
        consumer.dispose();
        onFail(errorMessage(reason));
      });
  }

  function applyStyle(target: VoiceDictationMode): void {
    const transcript = transcriptRef.current;
    if (transcript === null) {
      return;
    }
    const cached = styledRef.current.get(target.id);
    if (cached !== undefined) {
      setNotice(null);
      insert(cached, target.promptId === null ? null : target.label);
      return;
    }
    const prompt = target.promptKey === null ? null : promptEntry(target.promptKey);
    if (completionModel === null || prompt === null) {
      setNotice(t("ai.styleNeedsModel"));
      insert(transcript, null);
      return;
    }
    const request = buildVoiceFormatRequest({
      mode: target,
      selection: completionModel,
      prompt,
      transcript,
      requestId: crypto.randomUUID(),
    });
    stream(
      request,
      voiceDictationOrigin(target),
      target.label,
      (text) => {
        styledRef.current.set(target.id, text);
        insert(text, target.label);
      },
      (message) => {
        setNotice(t("ai.formattingFailed", { error: message }));
        insert(transcript, null);
      },
    );
  }

  function refine(): void {
    const ask = instruction.trim();
    const current = versions[versionIndex];
    const prompt = promptEntry(REFINE_PROMPT_KEY);
    if (ask.length === 0 || current === undefined || completionModel === null || prompt === null) {
      return;
    }
    setInstruction("");
    const request = buildVoiceFormatRequest({
      mode: modeRef.current,
      selection: completionModel,
      prompt,
      transcript: `Instruction: ${ask}\n\n---\n\n${current}`,
      requestId: crypto.randomUUID(),
    });
    stream(
      request,
      "voice:refine",
      t("ai.changingIt"),
      (text) => insert(text, t("ai.yourChange")),
      (message) => {
        setNotice(t("ai.changeFailed", { error: message }));
        setPhase({ kind: "inserted", label: null });
      },
    );
  }

  function replaceInserted(text: string): boolean {
    const view = getView();
    if (view === null || getNoteId() !== session.noteId) {
      setPhase({ kind: "failed", message: t("ai.otherNoteOpen") });
      return false;
    }
    const previous = insertedRef.current;
    let from: number;
    let to: number;
    if (previous !== null) {
      if (view.state.doc !== previous.doc) {
        setNotice(t("ai.noteWasEdited"));
        return false;
      }
      from = previous.from;
      to = previous.to;
    } else {
      const size = view.state.doc.content.size;
      from = Math.min(session.from, size);
      to = Math.min(session.to, size);
    }
    const tr = replaceRangeTransaction(view.state, from, to, text);
    const start = tr.mapping.map(from, -1);
    const end = tr.mapping.map(to, 1);
    view.dispatch(tr);
    insertedRef.current = { from: start, to: end, doc: view.state.doc };
    return true;
  }

  function insert(text: string, label: string | null): void {
    if (replaceInserted(text)) {
      setVersions((current) => {
        const next = [...current, text];
        setVersionIndex(next.length - 1);
        return next;
      });
    }
    setPhase({ kind: "inserted", label });
  }

  function showVersion(index: number): void {
    const text = versions[index];
    if (text === undefined || index === versionIndex) {
      return;
    }
    if (replaceInserted(text)) {
      setVersionIndex(index);
    }
  }

  function stopAndTranscribe(): void {
    const finished = recorder.stop();
    if (finished !== null) {
      void finished.then((recording) => transcribe(recording));
    }
  }

  function chooseMode(next: VoiceDictationMode): void {
    updateSettings(store, changeVoiceModeSelection(store.getState().settings, next));
    modeRef.current = next;
    if (phase.kind === "inserted") {
      applyStyle(next);
    }
  }

  function undoInsert(): void {
    const view = getView();
    const inserted = insertedRef.current;
    if (view !== null && inserted !== null && view.state.doc === inserted.doc) {
      view.dispatch(view.state.tr.delete(inserted.from, inserted.to));
    }
    close();
  }

  const recording = phase.kind === "recording";
  const paused = recording && recorder.state.paused;
  const showStyles = recording || phase.kind === "inserted";

  return (
    <div ref={frameRef} className="invisible fixed top-0 left-0 z-50">
      <div
        ref={barRef}
        tabIndex={-1}
        role="region"
        aria-label={t("ai.dictation")}
        className="dictation-bar-enter flex flex-col gap-2 rounded-xl border border-border bg-popover px-3 py-2.5 text-[12.5px] text-foreground shadow-md outline-none"
      >
        <div className="flex items-center gap-3">
          <StatusDot phase={phase.kind} paused={paused} />
          <div className="min-w-0 flex-1" role="status" aria-live="polite">
            {recording && recorder.state.error === null && (
              <Waveform sample={recorder.sampleLevel} paused={paused} />
            )}
            {recording && recorder.state.error !== null && (
              <span role="alert" className="text-destructive">
                {recorder.state.error}
              </span>
            )}
            {phase.kind === "loading" && <Muted>{t("ai.micStarting")}</Muted>}
            {phase.kind === "transcribing" && (
              <Muted>
                {t("ai.transcribingWith", { model: voiceModel?.label ?? t("ai.theModel") })}
              </Muted>
            )}
            {phase.kind === "writing" && <Muted>{phase.label}…</Muted>}
            {phase.kind === "inserted" && (
              <Muted>
                {phase.label === null
                  ? t("ai.inserted")
                  : t("ai.insertedAs", { style: phase.label.toLowerCase() })}
              </Muted>
            )}
            {phase.kind === "missing-model" && (
              <Muted>{t("ai.notDownloaded", { model: phase.label })}</Muted>
            )}
            {phase.kind === "failed" && (
              <span role="alert" className="text-destructive">
                {phase.message}
              </span>
            )}
          </div>
          {recording && (
            <span className="font-mono text-[11.5px] tabular-nums text-theme-secondary">
              {paused ? `${t("ai.paused")} ` : ""}
              {formatRecordingClock(recorder.state.seconds)}
            </span>
          )}
          {phase.kind === "inserted" && versions.length > 1 && (
            <div className="flex items-center gap-0.5 text-[11.5px] text-theme-secondary">
              <IconButton
                label={t("ai.previousVersion")}
                disabled={versionIndex === 0}
                onClick={() => showVersion(versionIndex - 1)}
              >
                ‹
              </IconButton>
              <span className="tabular-nums">
                {versionIndex + 1}/{versions.length}
              </span>
              <IconButton
                label={t("ai.nextVersion")}
                disabled={versionIndex === versions.length - 1}
                onClick={() => showVersion(versionIndex + 1)}
              >
                ›
              </IconButton>
            </div>
          )}
          <div className="flex items-center gap-1">
            {recording && (
              <>
                <BarButton onClick={recorder.togglePause} disabled={!recorder.state.recording}>
                  {paused ? t("ai.resume") : t("ai.pause")} <Kbd>Space</Kbd>
                </BarButton>
                <BarButton primary onClick={stopAndTranscribe} disabled={!recorder.state.recording}>
                  {t("ai.done")} <Kbd>↵</Kbd>
                </BarButton>
              </>
            )}
            {phase.kind === "missing-model" && (
              <BarButton
                primary
                onClick={() => {
                  close();
                  openDictationSettings();
                }}
              >
                {t("ai.downloadInSettings")}
              </BarButton>
            )}
            {phase.kind === "failed" && lastRecordingRef.current !== null && (
              <BarButton
                onClick={() => {
                  const last = lastRecordingRef.current;
                  if (last !== null) {
                    void transcribe(last);
                  }
                }}
              >
                {t("ai.retry")}
              </BarButton>
            )}
            {phase.kind === "inserted" && insertedRef.current !== null && (
              <>
                <BarButton onClick={undoInsert}>
                  {t("ai.undo")} <Kbd>⌫</Kbd>
                </BarButton>
                <BarButton primary onClick={close}>
                  {t("ai.keep")} <Kbd>↵</Kbd>
                </BarButton>
              </>
            )}
            {phase.kind !== "inserted" && (
              <BarButton onClick={close}>
                {t("common.cancel")} <Kbd>Esc</Kbd>
              </BarButton>
            )}
          </div>
        </div>

        {phase.kind === "writing" && phase.preview.length > 0 && (
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap text-theme-secondary">
            {phase.preview}
          </p>
        )}

        {showStyles && (
          <div
            className="flex flex-wrap items-center gap-1"
            role="radiogroup"
            aria-label={t("ai.style")}
          >
            {styles.map((candidate, index) => {
              const unavailable = !aiEnabled && candidate.promptId !== null;
              return (
                <button
                  key={candidate.id}
                  type="button"
                  role="radio"
                  aria-checked={candidate.id === mode.id}
                  aria-keyshortcuts={String(index + 1)}
                  disabled={unavailable}
                  title={
                    !unavailable
                      ? candidate.description
                      : locked
                        ? lockedNoteAiRefusal()
                        : t("ai.styleNeedsAi")
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseMode(candidate)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md py-0.5 pl-1 pr-2 text-[11.5px] transition-colors",
                    candidate.id === mode.id
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-theme-secondary hover:bg-sidebar-accent/50 hover:text-foreground",
                    "disabled:cursor-default disabled:text-theme-dim disabled:hover:bg-transparent",
                  )}
                >
                  <Kbd tight>{index + 1}</Kbd>
                  {candidate.label}
                </button>
              );
            })}
          </div>
        )}

        {phase.kind === "inserted" && canUseAi && (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              refine();
            }}
          >
            <input
              ref={refineRef}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder={t("ai.changePlaceholder")}
              aria-label={t("ai.askForChange")}
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-[12px] text-foreground outline-none placeholder:text-theme-dim focus:border-ring"
            />
            {instruction.trim().length > 0 && (
              <BarButton onClick={refine}>
                {t("ai.apply")} <Kbd>↵</Kbd>
              </BarButton>
            )}
          </form>
        )}

        {notice !== null && <p className="text-[11.5px] text-theme-secondary">{notice}</p>}
      </div>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-theme-secondary">{children}</span>;
}

function Kbd({ children, tight = false }: { children: ReactNode; tight?: boolean }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-4 min-w-4 items-center justify-center rounded border border-current/25 px-1 font-sans text-[10px] leading-none opacity-70",
        !tight && "ml-1.5",
      )}
    >
      {children}
    </kbd>
  );
}

type BarButtonProps = {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
};

function BarButton({ children, onClick, primary = false, disabled = false }: BarButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex cursor-pointer items-center rounded-md px-2 py-1 text-[12px] transition-colors disabled:cursor-default disabled:opacity-50",
        primary
          ? "bg-foreground text-background hover:bg-foreground/90"
          : "text-theme-secondary hover:bg-sidebar-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

type IconButtonProps = {
  children: ReactNode;
  label: string;
  onClick: () => void;
  disabled: boolean;
};

function IconButton({ children, label, onClick, disabled }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-sidebar-accent hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function StatusDot({ phase, paused }: { phase: Phase["kind"]; paused: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        phase === "recording" && !paused && "bg-destructive motion-safe:animate-pulse",
        phase === "recording" && paused && "bg-theme-secondary",
        (phase === "transcribing" || phase === "writing" || phase === "loading") &&
          "bg-theme-secondary motion-safe:animate-pulse",
        phase === "inserted" && "bg-foreground",
        (phase === "failed" || phase === "missing-model") && "bg-theme-dim",
      )}
    />
  );
}

const WAVE_STEP_PX = 4;
const WAVE_BAR_PX = 2;
const WAVE_SAMPLE_MS = 45;

type WaveformProps = {
  sample: () => number;
  paused: boolean;
};

function Waveform({ sample, paused }: WaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<number[]>([]);
  const sizeRef = useRef({ width: 0, height: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        sizeRef.current = {
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        };
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d") ?? null;
    if (canvas === null || context === null) {
      return;
    }
    const color = getComputedStyle(canvas).color;
    const history = historyRef.current;
    let smoothed = 0;
    let lastPush = performance.now();
    let frame = 0;

    function paint(progress: number, dim: boolean) {
      if (canvas === null || context === null) {
        return;
      }
      const { width, height } = sizeRef.current;
      if (width === 0 || height === 0) {
        return;
      }
      const ratio = window.devicePixelRatio || 1;
      if (
        canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)
      ) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      const capacity = Math.ceil(width / WAVE_STEP_PX) + 1;
      if (history.length > capacity) {
        history.splice(0, history.length - capacity);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      const middle = height / 2;
      for (let index = 0; index < history.length; index += 1) {
        const fromRight = history.length - 1 - index;
        const x = width - WAVE_BAR_PX - (fromRight + progress) * WAVE_STEP_PX;
        if (x < -WAVE_BAR_PX) {
          continue;
        }
        const level = history[index] ?? 0;
        const fade = Math.min(1, (x + 24) / 48);
        const bar = Math.max(2, level * (height - 2));
        context.globalAlpha = (dim ? 0.35 : 0.9) * Math.max(0, fade);
        context.beginPath();
        context.roundRect(x, middle - bar / 2, WAVE_BAR_PX, bar, 1);
        context.fill();
      }
      context.globalAlpha = 1;
    }

    if (paused) {
      frame = requestAnimationFrame(() => paint(0, true));
      return () => cancelAnimationFrame(frame);
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      smoothed += (sample() - smoothed) * 0.35;
      if (now - lastPush >= WAVE_SAMPLE_MS) {
        history.push(smoothed);
        lastPush = now;
      }
      paint(Math.min(1, (now - lastPush) / WAVE_SAMPLE_MS), false);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paused, sample]);

  return <canvas ref={canvasRef} aria-hidden="true" className="block h-6 w-full text-foreground" />;
}
