import { t } from "@/shared/i18n/translate";
import { useEffect, useMemo, useState } from "react";
import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { NoteTarget } from "@/features/editor/note-target";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { showToast } from "@/shared/ui/toast";
import { showsToasts } from "@/features/settings/settings-model";
import {
  aiActionOffered,
  aiActionOrigin,
  aiActionRefusal,
  aiEditorAction,
  buildAiActionRequest,
  type AiEditorAction,
} from "./catalog";
import { actionInputRange, actionInputText } from "./apply";
import { linkCandidates, linkContext } from "./links";
import { registerAiActionListener, rememberAiAction } from "./controller";
import { aiModelLabel } from "@/features/ai/menu/model";
import { lockedNoteAiRefusal, isWithheldFromAi } from "@/features/ai/locked-note";
import { AiLauncher } from "@/features/ai/menu/launcher";
import { AiMenu } from "@/features/ai/menu/menu";
import { AiRunCard } from "@/features/ai/run/card";
import { createRunSession } from "@/features/ai/run/session";
import { createDiagramRepair } from "./diagram-repair";
import { endAiRun, registerAiRun } from "@/features/ai/run/registry";
import { useRegisteredAiRun } from "@/features/ai/run/use-run";
import { requestModelSwitcher } from "@/features/ai/models/switcher-controller";
import { requestAiSettings } from "@/features/ai/settings/controller";
import { requestVoiceDictation } from "@/features/ai/voice/dictation-controller";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import { promptLibraryEntries, selectWorkspacePrompts } from "@/features/ai/prompts/library";
import {
  OLLAMA_PROVIDER_ID,
  parseAiModelSelection,
  selectRawAiModelSetting,
} from "@/features/ai/models/selection";

const LOCAL_PROVIDER_IDS: readonly string[] = [OLLAMA_PROVIDER_ID, "fake"];

type EditorCapture = {
  noteId: string;
  state: EditorState;
  note: EditorState;
};

type Stage =
  | { kind: "closed" }
  | { kind: "menu"; capture: EditorCapture; action: AiEditorAction | null };

type EditorActionHostProps = {
  store: RendererStore;
  signal: AbortSignal;
  selectNoteId: (state: RendererState) => string | null;
  getView: () => EditorView | null;
  getNoteId: () => string | null;
  getNoteTarget: () => NoteTarget | null;
};

function selectToastsOn(state: RendererState): boolean {
  return showsToasts(state.settings);
}

/**
 * Owns every transient AI editor surface. It mounts only inside the opt-in
 * gate, so with AI off no launcher, menu, preview buffer, provider module, or
 * model lookup exists at all — and nothing here runs on startup, typing, save,
 * or navigation.
 *
 * A run is not component state: it lives in the run registry under the note it
 * was fired against, so switching notes hides its card and switching back
 * shows it again, with whatever streamed meanwhile already in it.
 */
export function AiEditorActionHost({
  store,
  signal,
  selectNoteId,
  getView,
  getNoteId,
  getNoteTarget,
}: EditorActionHostProps) {
  const [stage, setStage] = useState<Stage>({ kind: "closed" });
  const [blocked, setBlocked] = useState<string | null>(null);
  const [runLive, setRunLive] = useState(false);

  const noteId = useRendererSelector(store, selectNoteId);
  const withheld = useRendererSelector(store, (state) => {
    const id = selectNoteId(state);
    return id !== null && isWithheldFromAi(state, id);
  });
  const registered = useRegisteredAiRun(noteId);
  const storedPrompts = useRendererSelector(store, selectWorkspacePrompts);
  const rawModel = useRendererSelector(store, selectRawAiModelSetting);
  const model = useMemo(() => parseAiModelSelection(rawModel), [rawModel]);
  const modelLabel = aiModelLabel(model?.providerId ?? null, model?.modelId ?? null);
  const remote = model !== null && !LOCAL_PROVIDER_IDS.includes(model.providerId);

  // Serialising the note is the expensive half of opening the menu, so it is
  // read once per capture rather than once per render of a surface that stays
  // on screen while the writer types a translation target.
  const menuInputs = useMemo(() => {
    if (stage.kind !== "menu") {
      return null;
    }
    const selection = actionInputText(stage.capture.state, "selection");
    return {
      selection,
      note: actionInputText(stage.capture.note, "note"),
      hasSelection: selection.trim().length > 0,
    };
  }, [stage]);

  function captureEditor(): EditorCapture | null {
    const view = getView();
    const noteId = getNoteId();
    if (view === null || noteId === null) {
      return null;
    }
    return { noteId, state: view.state, note: getNoteTarget()?.state ?? view.state };
  }

  function openMenu(actionId: string | null): void {
    const capture = captureEditor();
    if (capture === null) {
      return;
    }
    setBlocked(isWithheldFromAi(store.getState(), capture.noteId) ? lockedNoteAiRefusal() : null);
    setStage({
      kind: "menu",
      capture,
      action: actionId === null ? null : aiEditorAction(actionId),
    });
  }

  function actionContext(noteId: string, action: AiEditorAction, input: string): string {
    return action.outcome === "links"
      ? linkContext(linkCandidates(store.getState(), noteId, input))
      : "";
  }

  /**
   * A repeat skips the menu, so its refusal has nowhere to land unless the menu
   * is opened for it: on the action's own pane when it takes an instruction,
   * on the list otherwise, where "Select some text first" is already a row.
   */
  function repeatAction(action: AiEditorAction, instruction: string): void {
    const capture = captureEditor();
    if (capture === null) {
      return;
    }
    if (!startRun(capture, action, instruction)) {
      setStage({ kind: "menu", capture, action: action.instruction === null ? null : action });
    }
  }

  useEffect(() => {
    if (withheld && noteId !== null) {
      endAiRun(noteId);
    }
  }, [withheld, noteId, registered]);

  useEffect(() =>
    registerAiActionListener({
      isFocused: () => getView()?.hasFocus() === true,
      open: openMenu,
      repeat: repeatAction,
    }),
  );

  /**
   * Turns a chosen action into a live run, or into the reason it cannot be one.
   * Every refusal is answered in the menu the writer is still looking at, so a
   * blocked action never opens a run card that has nothing to show.
   */
  function startRun(capture: EditorCapture, action: AiEditorAction, instruction: string): boolean {
    const source = action.scope === "note" ? capture.note : capture.state;
    const input = actionInputText(source, action.scope);
    const failure = aiActionRefusal({
      state: store.getState(),
      noteId: capture.noteId,
      action,
      input,
      instruction,
      hasModel: model !== null,
    });
    if (failure !== null || model === null) {
      setBlocked(failure);
      return false;
    }
    const prompt = promptLibraryEntries(storedPrompts).find(
      (entry) => entry.builtInId === action.promptId,
    );
    if (prompt === undefined) {
      setBlocked(t("ai.promptMissing"));
      return false;
    }
    const range = actionInputRange(source, action.scope);
    const request = buildAiActionRequest({
      action,
      selection: model,
      systemPrompt: prompt.systemPrompt,
      parameters: prompt.parameters,
      input,
      instruction,
      requestId: crypto.randomUUID(),
      context: actionContext(capture.noteId, action, input),
    });
    const session = createRunSession({
      origin: aiActionOrigin(action),
      signal,
      repair: action.outcome === "diagram" ? createDiagramRepair() : undefined,
    });
    registerAiRun(
      {
        action,
        target: { noteId: capture.noteId, from: range.from, to: range.to, input },
        request,
        modelLabel,
        session,
      },
      {
        signal,
        onStopped: (entry) => {
          if (selectToastsOn(store.getState())) {
            showToast({ message: t("ai.stoppedOnLeave", { action: entry.action.label }) });
          }
        },
      },
    );
    setBlocked(null);
    setStage({ kind: "closed" });
    rememberAiAction(action.id, instruction);
    session.fire(request);
    return true;
  }

  return (
    <>
      <AiLauncher
        state={
          registered !== null
            ? runLive
              ? "working"
              : "settled"
            : stage.kind === "menu"
              ? "menu"
              : "idle"
        }
        getView={getView}
        onOpen={() => openMenu(null)}
      />
      {stage.kind === "menu" && menuInputs !== null && (
        <AiMenu
          key={stage.action?.id ?? "picker"}
          getView={getView}
          from={stage.capture.state.selection.from}
          to={stage.capture.state.selection.to}
          hasSelection={menuInputs.hasSelection}
          offered={(action) => aiActionOffered(action, store.getState().settings)}
          contextFor={(action) => actionContext(stage.capture.noteId, action, menuInputs.note)}
          selectionInput={menuInputs.selection}
          noteInput={menuInputs.note}
          modelLabel={modelLabel}
          remote={remote}
          blocked={blocked}
          initialAction={stage.action}
          onRun={(action, instruction) => startRun(stage.capture, action, instruction)}
          onChangeModel={requestModelSwitcher}
          onOpenSettings={() => {
            setStage({ kind: "closed" });
            requestAiSettings();
          }}
          onOpenPrompts={() => {
            setStage({ kind: "closed" });
            window.location.hash = appRouteHash("prompt-playground");
          }}
          onDictate={
            hasTauriRuntime()
              ? () => {
                  setStage({ kind: "closed" });
                  getView()?.focus();
                  requestVoiceDictation();
                }
              : undefined
          }
          onClose={() => setStage({ kind: "closed" })}
        />
      )}
      {registered !== null && (
        <AiRunCard
          key={registered.request.requestId}
          store={store}
          action={registered.action}
          target={registered.target}
          session={registered.session}
          modelLabel={registered.modelLabel}
          getView={getView}
          getNoteId={getNoteId}
          getNoteTarget={getNoteTarget}
          onLiveChange={setRunLive}
          onClose={() => endAiRun(registered.target.noteId, registered)}
        />
      )}
    </>
  );
}
