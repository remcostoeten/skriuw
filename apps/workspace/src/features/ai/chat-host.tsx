import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { noop } from "@skriuw/shared/helpers/noop";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { AiCompletionRequest } from "@/contracts/ai";
import { AI_ACTION_RETRY_COUNT, AI_ACTION_TIMEOUT_MS } from "@/features/ai/actions/catalog";
import { registerAiChat, type AiChatKind } from "@/features/ai/chat/controller";
import {
  chatMaterial,
  chatPrompt,
  chatScopeNoteIds,
  retrieveChatNotes,
  type ChatScope,
  type ChatSource,
  type ChatTurn,
} from "@/features/ai/chat/retrieval";
import { lockedNoteAiRefusal, isWithheldFromAi } from "@/features/ai/locked-note";
import {
  OLLAMA_PROVIDER_ID,
  parseAiModelSelection,
  selectRawAiModelSetting,
} from "@/features/ai/models/selection";
import { requestModelSwitcher } from "@/features/ai/models/switcher-controller";
import { promptLibraryEntries, selectWorkspacePrompts } from "@/features/ai/prompts/library";
import { useAiRun } from "@/features/ai/run/use-run";
import { searchWorkspace } from "@/platform/runtime/commands";
import { CloseIcon } from "@/shared/icons/static";
import { Button } from "@/shared/ui/button";

const LOCAL_PROVIDER_IDS: readonly string[] = [OLLAMA_PROVIDER_ID, "fake"];

type Props = {
  store: RendererStore;
  signal: AbortSignal;
  onOpenNote: (noteId: string) => void;
};

type Chat = { id: number; scope: ChatScope };

type Asked = {
  question: string;
  sources: readonly ChatSource[];
  payload: string;
};

function scopeFor(state: RendererState, kind: AiChatKind): ChatScope | null {
  const noteId = state.activeNoteId;
  if (noteId === null) return null;
  return kind === "note"
    ? { kind, noteId }
    : { kind, folderId: state.nodes.get(noteId)?.parentId ?? null };
}

function scopeLabel(state: RendererState, scope: ChatScope): string {
  if (scope.kind === "note") return state.nodes.get(scope.noteId)?.title || t("ai.untitled");
  if (scope.folderId === null) return t("ai.allNotes");
  return state.nodes.get(scope.folderId)?.title || t("ai.untitled");
}

function selectSourceNodes(state: RendererState): RendererState["sourceNodes"] {
  return state.sourceNodes;
}

type AnswerProps = {
  question: string;
  answer: string;
  sources: readonly ChatSource[];
  onOpenNote: (noteId: string) => void;
};

function Answer({ question, answer, sources, onOpenNote }: AnswerProps) {
  const t = useT();
  return (
    <li className="flex flex-col gap-1.5">
      <p className="m-0 self-end rounded-lg bg-foreground/10 px-2.5 py-1.5 text-[13px] text-foreground">
        {question}
      </p>
      {answer !== "" && (
        <p className="m-0 whitespace-pre-wrap text-[13px] leading-[1.55] text-foreground [overflow-wrap:anywhere]">
          {answer}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-theme-secondary">
        <span>{t("ai.chatFrom")}</span>
        {sources.map((source) => (
          <button
            key={source.noteId}
            type="button"
            className="cursor-pointer rounded-md bg-foreground/7 px-1.5 py-0.5 text-foreground/85 outline-none transition-colors hover:bg-foreground/12 focus-visible:bg-foreground/16"
            onClick={() => onOpenNote(source.noteId)}
          >
            {source.title}
          </button>
        ))}
        {answer !== "" && (
          <button
            type="button"
            className="ml-auto cursor-pointer rounded-md px-1.5 py-0.5 outline-none transition-colors hover:bg-foreground/12 hover:text-foreground focus-visible:bg-foreground/16 focus-visible:text-foreground"
            onClick={() => void navigator.clipboard?.writeText(answer).catch(noop)}
          >
            {t("ai.copy")}
          </button>
        )}
      </div>
    </li>
  );
}

type PanelProps = Props & {
  scope: ChatScope;
  onClose: () => void;
};

function ChatPanel({ store, signal, scope, onOpenNote, onClose }: PanelProps) {
  const t = useT();
  const rawModel = useRendererSelector(store, selectRawAiModelSetting);
  const model = useMemo(() => parseAiModelSelection(rawModel), [rawModel]);
  useRendererSelector(store, selectSourceNodes);
  const { run, fire, cancel } = useAiRun(signal, { origin: `chat:${scope.kind}` });
  const [turns, setTurns] = useState<readonly ChatTurn[]>([]);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [question, setQuestion] = useState("");
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [showPayload, setShowPayload] = useState(false);
  const attempt = useRef(0);

  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  const state = store.getState();
  const label = scopeLabel(state, scope);
  const busy = searching || run.phase === "streaming";

  function readable(sources: readonly ChatSource[]): boolean {
    return sources.every((source) => !isWithheldFromAi(state, source.noteId));
  }

  async function ask(text: string): Promise<void> {
    if (model === null) return;
    const prompt = promptLibraryEntries(selectWorkspacePrompts(store.getState())).find(
      (entry) => entry.builtInId === "ask-notes",
    );
    if (prompt === undefined) {
      setProblem(t("ai.promptMissing"));
      return;
    }
    const history =
      asked !== null && run.phase === "done"
        ? [...turns, { question: asked.question, answer: run.preview, sources: asked.sources }]
        : turns;
    const own = ++attempt.current;
    setTurns(history);
    setAsked(null);
    setProblem(null);
    setShowPayload(false);
    setSearching(true);
    try {
      const current = store.getState();
      const noteIds = await retrieveChatNotes(
        current,
        chatScopeNoteIds(current, scope),
        text,
        searchWorkspace,
      );
      if (own !== attempt.current) return;
      const latest = store.getState();
      const material = chatMaterial(latest, scope, noteIds, text);
      if (!material.ok) {
        setProblem(material.message);
        return;
      }
      const payload = chatPrompt(latest, material.text, history, text);
      const request: AiCompletionRequest = {
        requestId: crypto.randomUUID(),
        providerId: model.providerId,
        modelId: model.modelId,
        systemPrompt: prompt.systemPrompt,
        userPrompt: payload,
        parameters: {
          maxOutputBytes: prompt.parameters.maxOutputBytes,
          timeoutMs: AI_ACTION_TIMEOUT_MS,
          retryCount: AI_ACTION_RETRY_COUNT,
          temperatureMillis: prompt.parameters.temperatureMillis,
          topPMillis: null,
        },
      };
      setAsked({ question: text, sources: material.sources, payload });
      setQuestion("");
      fire(request);
    } catch (error) {
      console.error("chat retrieval failed", error);
      if (own === attempt.current) setProblem(t("ai.chatSearchFailed"));
    } finally {
      if (own === attempt.current) setSearching(false);
    }
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    const text = question.trim();
    if (text !== "" && !busy) void ask(text);
  }

  function stop(): void {
    attempt.current += 1;
    setSearching(false);
    cancel();
  }

  const failure =
    asked === null
      ? null
      : run.phase === "error"
        ? (run.error?.message ?? t("ai.providerStopped"))
        : run.phase === "timeout"
          ? t("ai.requestTimedOut")
          : run.phase === "cancelled"
            ? t("ai.stopped")
            : null;

  return (
    <aside
      aria-label={t("ai.chatAbout", { scope: label })}
      className="fixed top-3 right-3 bottom-3 z-40 flex w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-[calc(var(--radius)+3px)] border border-border bg-popover font-sans text-popover-foreground shadow-[0_14px_40px_hsl(var(--scrim)/0.3)]"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="m-0 min-w-0 flex-1 truncate text-[13px] font-[560] text-foreground">
          {t("ai.chatAbout", { scope: label })}
        </h2>
        <button
          type="button"
          aria-label={t("ai.closeChat")}
          className="flex size-7 cursor-pointer items-center justify-center rounded-md text-theme-secondary outline-none hover:bg-theme-hover hover:text-foreground focus-visible:bg-theme-hover focus-visible:text-foreground"
          onClick={onClose}
        >
          <CloseIcon size={12} />
        </button>
      </header>
      <ul className="m-0 flex min-h-0 flex-1 list-none flex-col gap-4 overflow-y-auto p-3">
        {turns.map((turn, index) =>
          readable(turn.sources) ? (
            <Answer key={index} {...turn} onOpenNote={onOpenNote} />
          ) : (
            <li key={index} className="text-[12px] text-theme-dim">
              {lockedNoteAiRefusal()}
            </li>
          ),
        )}
        {asked !== null && readable(asked.sources) && (
          <Answer
            question={asked.question}
            answer={run.preview}
            sources={asked.sources}
            onOpenNote={onOpenNote}
          />
        )}
        {asked !== null && readable(asked.sources) && (
          <li>
            <button
              type="button"
              aria-expanded={showPayload}
              className="cursor-pointer rounded-[3px] px-1 py-0.5 text-[11px] text-theme-secondary underline underline-offset-2 outline-none hover:text-foreground focus-visible:bg-foreground/14 focus-visible:text-foreground"
              onClick={() => setShowPayload((open) => !open)}
            >
              {showPayload ? t("ai.hideSent") : t("ai.showSent")}
            </button>
            {showPayload && (
              <pre className="m-0 mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11.5px] text-foreground/85 [overflow-wrap:anywhere]">
                {asked.payload}
              </pre>
            )}
          </li>
        )}
      </ul>
      <p role="status" aria-live="polite" className="m-0 px-3 text-[11.5px] text-theme-secondary">
        {searching ? t("ai.searchingNotes") : run.phase === "streaming" ? t("ai.answering") : ""}
      </p>
      {(problem ?? failure) !== null && (
        <p role="alert" className="m-0 px-3 py-1 text-[11.5px] text-destructive">
          {problem ?? failure}
        </p>
      )}
      <form className="flex flex-col gap-2 border-t border-border p-3" onSubmit={submit}>
        <textarea
          autoFocus
          rows={2}
          aria-label={t("ai.question")}
          placeholder={t("ai.askAbout", { scope: label })}
          className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-theme-dim focus-visible:border-ring"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              submit(event);
            }
          }}
        />
        <div className="flex items-center gap-2">
          {busy ? (
            <Button onClick={stop}>{t("ai.stop")}</Button>
          ) : (
            <Button type="submit" variant="primary" disabled={model === null || !question.trim()}>
              {t("ai.ask")}
            </Button>
          )}
          <button
            type="button"
            className="ml-auto cursor-pointer rounded-lg bg-foreground/7 px-2 py-[3px] text-[11px] text-foreground/85 outline-none hover:bg-foreground/12 hover:text-foreground focus-visible:bg-foreground/16"
            onClick={requestModelSwitcher}
          >
            {model === null ? t("ai.chooseModel") : t("ai.changeModel")}
          </button>
        </div>
        {model !== null && (
          <p className="m-0 text-[11px] text-muted-foreground">
            {t(
              LOCAL_PROVIDER_IDS.includes(model.providerId)
                ? "ai.chatGoesLocal"
                : "ai.chatGoesRemote",
              { scope: label, provider: model.providerId, model: model.modelId },
            )}
          </p>
        )}
      </form>
    </aside>
  );
}

export function AiChatHost({ store, signal, onOpenNote }: Props) {
  const [chat, setChat] = useState<Chat | null>(null);
  const nextId = useRef(0);
  const noteWithheld = useRendererSelector(
    store,
    (state) => chat?.scope.kind === "note" && isWithheldFromAi(state, chat.scope.noteId),
  );

  useEffect(
    () =>
      registerAiChat((kind) => {
        const scope = scopeFor(store.getState(), kind);
        if (scope === null) return;
        nextId.current += 1;
        setChat({ id: nextId.current, scope });
      }),
    [store],
  );

  if (chat === null || noteWithheld) return null;
  return (
    <ChatPanel
      key={chat.id}
      store={store}
      signal={signal}
      scope={chat.scope}
      onOpenNote={onOpenNote}
      onClose={() => setChat(null)}
    />
  );
}
