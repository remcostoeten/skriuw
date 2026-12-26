import { useT } from "@/shared/i18n/use-t";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "prosemirror-view";
import { detectPlatform } from "@remcostoeten/use-shortcut/constants";
import { noop } from "@skriuw/shared/helpers/noop";
import { diffWords, type DiffSegment } from "@/shared/text/word-diff";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { KeyCaps } from "@/shared/ui/key-caps";
import { setSuggestionPreview } from "@/features/editor/suggestions";
import type { NoteTarget } from "@/features/editor/note-target";
import { MarkdownDiffHunks } from "@/features/history/diff-hunks";
import { commitReferenceOperations } from "@/store/commit";
import { renameNode } from "@/features/notes/operations";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { ReferenceOperation } from "@skriuw/renderer-core/references/types";
import {
  keptPlanItems,
  parseActionPlan,
  planApplyError,
  type AiPlanItem,
} from "@/features/ai/actions/plan";
import { diagramResultParts, diagramResultText } from "@/features/ai/actions/diagram-repair";
import type { AiEditorAction } from "@/features/ai/actions/catalog";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import { formatDueLabel } from "@skriuw/renderer-core/tasks/due-dates";
import { formatRecurrenceLabel } from "@skriuw/renderer-core/tasks/recurrence";
import {
  appendTagPlanTransaction,
  appendTaskPlanTransaction,
  insertBelowTransaction,
  liveEditorRefusal,
  replaceRangeTransaction,
  type AiTagReference,
} from "@/features/ai/actions/apply";
import {
  aiActionStatusLine,
  canRetryRun,
  noteReplacementDiff,
  runHasResult,
  runIsStreaming,
  type AiActionTarget,
} from "@/features/ai/actions/model";
import {
  aiErrorHint,
  aiRunElapsedLabel,
  aiRunIsAbortable,
  aiRunStallNote,
  aiRunSteps,
  aiRunTone,
} from "./progress";
import type { RunSession } from "./session";
import { useRunSession } from "./use-run";
import { AiRunResultBody } from "./result-body";
import { useAiReview } from "./review";

type Props = {
  store: RendererStore;
  action: AiEditorAction;
  target: AiActionTarget;
  /** Owned by the run registry, which outlives this card; it is never disposed here. */
  session: RunSession;
  modelLabel: string | null;
  getView: () => EditorView | null;
  getNoteId: () => string | null;
  getNoteTarget: () => NoteTarget | null;
  /** Reports whether the provider is still working, for the launcher's label. */
  onLiveChange: (live: boolean) => void;
  onClose: () => void;
};

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

const PRIMARY_ACTION = "skriuw-suggestion-primary";
const QUIET_ACTION = "skriuw-suggestion-quiet";

function applyKeys(): string[] {
  return detectPlatform() === "mac" ? ["⌘", "↵"] : ["Ctrl", "↵"];
}

function createHost(): HTMLDivElement {
  const host = document.createElement("div");
  host.className = "skriuw-suggestion";
  host.setAttribute("role", "group");
  return host;
}

/**
 * The card is pinned to the pane rather than written into the note, so it
 * stays on screen however far the writer scrolls. Until the pane is known it
 * falls back to the body, where it is still visible.
 */
function usePaneHost(host: HTMLElement, getView: () => EditorView | null): void {
  useLayoutEffect(() => {
    const pane = getView()?.dom.closest<HTMLElement>(".editor-pane") ?? document.body;
    pane.append(host);
    return () => host.remove();
  }, [getView, host]);
}

/**
 * A clock that only runs while the card needs one. Elapsed time is the only
 * honest progress signal a stream can offer before its first token, so it ticks
 * at a rate a reader can follow and stops dead the moment the run settles.
 */
function useRunClock(active: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function taskMarkers({ dueDate, recurrence }: AiPlanItem): string {
  return [
    dueDate ? formatDueLabel(dueDate, todayKey()) : "",
    recurrence ? formatRecurrenceLabel(recurrence) : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Every AI run, from the request leaving to the result being accepted, in one
 * card pinned over the note. Nothing here writes to the document until the
 * writer says so, so stopping, failing, and discarding are all the same
 * outcome for the note: unchanged.
 */
export function AiRunCard({
  store,
  action,
  target,
  session,
  modelLabel,
  getView,
  getNoteId,
  getNoteTarget,
  onLiveChange,
  onClose,
}: Props) {
  const t = useT();
  const run = useRunSession(session);
  const { retry, cancel, reply } = session;
  const [replyText, setReplyText] = useState("");

  function liveTarget(): NoteTarget | null {
    return action.scope === "note" ? getNoteTarget() : getView();
  }

  // A card can mount onto a run that started before the writer left the note.
  // What the run would apply to is checked on the way back in, so a range that
  // moved meanwhile is refused where the writer can read it, not on accept.
  const [applyError, setApplyError] = useState<string | null>(() => {
    if (getNoteId() !== target.noteId) {
      return null;
    }
    const editor = liveTarget();
    return editor === null
      ? null
      : liveEditorRefusal(editor.state, target, action.scope, getNoteId());
  });
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const [seenRequestId, setSeenRequestId] = useState(run.requestId);
  if (seenRequestId !== run.requestId) {
    setSeenRequestId(run.requestId);
    setApplyError(null);
    setExcluded(new Set());
    setCopied(false);
  }

  const hostRef = useRef<HTMLDivElement | null>(null);
  hostRef.current ??= createHost();
  const host = hostRef.current;
  usePaneHost(host, getView);
  useLayoutEffect(() => {
    host.setAttribute("aria-label", t("ai.runLabel"));
  }, [host, t]);
  const sessionKey = useMemo(() => crypto.randomUUID(), []);
  const copiedTimerRef = useRef<number | null>(null);
  const closedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const streaming = runIsStreaming(run);
  const settled = !streaming && run.phase !== "composing";
  const showResult = runHasResult(run);
  const isPlan = action.outcome === "tasks" || action.outcome === "tags";
  const isReplacement = action.outcome === "text";
  const now = useRunClock(streaming);
  const elapsed = aiRunElapsedLabel(run.startedAt, now);
  const stall = aiRunStallNote(run, now);
  const steps = useMemo(() => aiRunSteps(run, modelLabel), [modelLabel, run, t]);
  const failure =
    run.phase === "error" || run.phase === "timeout" || run.phase === "cancelled"
      ? aiActionStatusLine(run, action)
      : null;
  const hint = run.phase === "error" ? aiErrorHint(run.error) : null;
  const tone = aiRunTone(run);

  useLayoutEffect(() => {
    host.dataset.tone = tone;
  }, [host, tone]);

  const onLiveChangeRef = useRef(onLiveChange);
  onLiveChangeRef.current = onLiveChange;
  useEffect(() => {
    onLiveChangeRef.current(streaming);
    return () => onLiveChangeRef.current(false);
  }, [streaming]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  function close(): void {
    if (closedRef.current) {
      return;
    }
    closedRef.current = true;
    onCloseRef.current();
  }

  // The range is painted by the editor, so every change to what the card says
  // about it has to be pushed back in. Clearing is deliberately not this
  // effect's cleanup: a redraw would then read as a dismissal and end the
  // review the moment the run settled.
  //
  // Only a replacement strikes the range through. A summary, a title, or a
  // task list adds to the note rather than replacing anything, so marking the
  // text it read as doomed would be a lie.
  //
  // The dismissal the plugin reports is "the editor dropped this preview",
  // which is only a review ending when the editor dropped it on its own. Our
  // own teardown also drops it, and under a double-invoked effect that teardown
  // runs between two mounts — closing the card in the same tick it opened.
  // The guard tells the two apart.
  //
  // When the note comes back, this card mounts in the same commit that swaps
  // the note into the editor, and its effect runs before the editor's does. A
  // first attempt that finds the editor still showing the previous note waits
  // one microtask, by which point the swap has landed.
  const tearingDownRef = useRef(false);
  useEffect(() => {
    tearingDownRef.current = false;
    const strikes = isReplacement && action.scope === "selection";
    function attach(): boolean {
      const view = getView();
      if (view === null || getNoteId() !== target.noteId) {
        return false;
      }
      setSuggestionPreview(view, {
        key: sessionKey,
        from: strikes ? target.from : target.to,
        to: target.to,
        settled,
        onDismiss: () => {
          if (!tearingDownRef.current) {
            close();
          }
        },
      });
      return true;
    }
    if (!attach()) {
      queueMicrotask(() => {
        if (!tearingDownRef.current) {
          attach();
        }
      });
    }
    return () => {
      tearingDownRef.current = true;
    };
  }, [
    action.scope,
    getNoteId,
    getView,
    isReplacement,
    sessionKey,
    settled,
    target.from,
    target.noteId,
    target.to,
  ]);

  useEffect(
    () => () => {
      const view = getView();
      if (view !== null) {
        setSuggestionPreview(view, null);
      }
    },
    [getView],
  );

  const plan = useMemo(() => {
    if (run.phase !== "done" || !isPlan) {
      return null;
    }
    const outcome = action.outcome === "tasks" ? "tasks" : "tags";
    return parseActionPlan(outcome, run.preview);
  }, [action.outcome, isPlan, run.phase, run.preview]);
  const planItems: readonly AiPlanItem[] = plan !== null && plan.ok ? plan.items : [];
  const review = useAiReview({
    store,
    outcome: action.outcome,
    requestId: run.requestId,
    result: showResult ? run.preview : null,
    target,
    getNoteId,
    getNoteTarget,
  });
  const chosen = useMemo(() => keptPlanItems(planItems, excluded), [excluded, planItems]);

  /**
   * Everything that writes to the document goes through here so a stale result
   * is refused in exactly one place, whatever the writer pressed.
   */
  function withLiveEditor(apply: (editor: NoteTarget) => string | null): void {
    const editor = liveTarget();
    if (editor === null) {
      setApplyError(t("ai.editorUnavailable"));
      return;
    }
    const refusal = liveEditorRefusal(editor.state, target, action.scope, getNoteId());
    if (refusal !== null) {
      setApplyError(refusal);
      return;
    }
    // The preview is torn down only once the change has actually landed. An
    // apply that refuses itself — an empty title, a plan that cannot be built —
    // has to leave the card standing, or the writer never reads why.
    const failure = apply(editor);
    if (failure !== null) {
      setApplyError(failure);
      return;
    }
    const view = getView();
    if (view !== null) {
      setSuggestionPreview(view, null);
    }
    close();
    view?.focus();
  }

  function accept(): void {
    withLiveEditor((editor) => {
      editor.dispatch(
        replaceRangeTransaction(editor.state, target.from, target.to, run.preview.trim()),
      );
      return null;
    });
  }

  function insertBelow(): void {
    withLiveEditor((editor) => {
      editor.dispatch(insertBelowTransaction(editor.state, target.to, run.preview.trim()));
      return null;
    });
  }

  function insertDiagram(): void {
    withLiveEditor((editor) => {
      editor.dispatch(
        insertBelowTransaction(editor.state, target.to, diagramResultText(run.preview)),
      );
      return null;
    });
  }

  function renameFromResult(): void {
    const title = run.preview.trim().split("\n")[0]?.trim() ?? "";
    if (title.length === 0) {
      setApplyError(t("ai.emptyTitle"));
      return;
    }
    withLiveEditor(() => {
      renameNode(store, target.noteId, title);
      return null;
    });
  }

  function applyTaskPlan(): void {
    const failure = planApplyError("tasks", chosen);
    if (failure !== null) {
      setApplyError(failure);
      return;
    }
    withLiveEditor((editor) => {
      const transaction = appendTaskPlanTransaction(editor.state, chosen);
      if (transaction === null) {
        return t("ai.tasksNotAdded");
      }
      editor.dispatch(transaction);
      return null;
    });
  }

  function applyTagPlan(): void {
    const failure = planApplyError("tags", chosen);
    if (failure !== null) {
      setApplyError(failure);
      return;
    }
    const state = store.getState();
    const existing = new Map(
      [...state.tags.values()].map((tag) => [tag.name.toLowerCase(), tag] as const),
    );
    const at = Date.now();
    const creations: ReferenceOperation[] = [];
    const references: AiTagReference[] = [];
    for (const item of chosen) {
      const match = existing.get(item.text.toLowerCase());
      if (match !== undefined) {
        references.push({ id: match.id, name: match.name });
        continue;
      }
      const id = crypto.randomUUID();
      creations.push({
        type: "create_tag",
        tag: {
          id,
          name: item.text,
          color: null,
          createdAt: at,
          updatedAt: at,
          createdIn: target.noteId,
        },
      });
      references.push({ id, name: item.text });
    }
    withLiveEditor((editor) => {
      const transaction = appendTagPlanTransaction(editor.state, references);
      if (transaction === null) {
        return t("ai.tagsNotAdded");
      }
      if (creations.length > 0) {
        commitReferenceOperations(store, creations);
      }
      editor.dispatch(transaction);
      return null;
    });
  }

  function applyReview(): void {
    if (review !== null) {
      withLiveEditor(review.apply);
    }
  }

  function discard(): void {
    if (aiRunIsAbortable(run)) {
      cancel();
    }
    const view = getView();
    if (view !== null) {
      setSuggestionPreview(view, null);
      view.focus();
    }
    close();
  }

  function copyResult(): void {
    void navigator.clipboard
      ?.writeText(run.preview)
      .then(() => {
        setCopied(true);
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(noop);
  }

  const segments = useMemo<readonly DiffSegment[]>(() => {
    if (!showResult || !isReplacement) {
      return [];
    }
    return diffWords(target.input, run.preview.trim()).after;
  }, [isReplacement, run.preview, showResult, target.input]);

  const noteDiff = useMemo(() => {
    if (!showResult || !isReplacement || action.scope !== "note") {
      return null;
    }
    return noteReplacementDiff(target.input, run.preview.trim());
  }, [action.scope, isReplacement, run.preview, showResult, target.input]);

  const hasDiagram =
    showResult && diagramResultParts(run.preview).some((part) => part.kind === "diagram");

  const isRewrite =
    hasDiagram || segments.every((segment) => segment.changed || segment.text.trim().length === 0);

  const addedWords = useMemo(() => {
    if (!showResult || !isReplacement) {
      return 0;
    }
    return wordCount(run.preview) - wordCount(target.input);
  }, [isReplacement, run.preview, showResult, target.input]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && event.target instanceof HTMLInputElement && replyText !== "") {
        event.preventDefault();
        setReplyText("");
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        discard();
        return;
      }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && showResult) {
        event.preventDefault();
        if (review !== null) {
          applyReview();
        } else if (isReplacement) {
          accept();
        } else if (action.outcome === "diagram") {
          insertDiagram();
        } else if (action.outcome === "title") {
          renameFromResult();
        } else if (action.outcome === "tasks") {
          applyTaskPlan();
        } else {
          applyTagPlan();
        }
      }
    }
    host.addEventListener("keydown", handleKeyDown);
    return () => host.removeEventListener("keydown", handleKeyDown);
  });

  const planMessage = plan !== null && !plan.ok ? plan.message : (review?.error ?? null);

  return createPortal(
    <>
      <div className="skriuw-suggestion-header">
        <span className="skriuw-suggestion-tone" aria-hidden="true" />
        <span className="skriuw-suggestion-label">{action.label}</span>
        {modelLabel !== null && <span className="skriuw-suggestion-model">{modelLabel}</span>}
        <span role="status" aria-live="polite" className="sr-only">
          {aiActionStatusLine(run, action)}
        </span>
        <span className="skriuw-suggestion-count">
          {streaming
            ? `${elapsed ?? ""}${elapsed !== null && run.preview.length > 0 ? " · " : ""}${
                run.preview.length > 0 ? t("ai.charCount", { count: run.preview.length }) : ""
              }`
            : noteDiff !== null
              ? t("ai.lineDelta", {
                  added: noteDiff.stats.added,
                  removed: noteDiff.stats.removed,
                })
              : showResult && isReplacement
                ? t("ai.wordDelta", { delta: `${addedWords >= 0 ? "+" : ""}${addedWords}` })
                : ""}
        </span>
      </div>

      {(streaming || failure !== null) && (
        <ol className="skriuw-run-steps" aria-label={t("ai.runProgress")}>
          {steps.map((step) => (
            <li key={step.id} className="skriuw-run-step" data-state={step.state}>
              <span className="skriuw-run-step-dot" aria-hidden="true" />
              <span className="skriuw-run-step-label">{step.label}</span>
            </li>
          ))}
        </ol>
      )}

      {streaming && run.preview.length === 0 && (
        <div className="skriuw-run-skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      )}

      {noteDiff !== null && (
        <div className="skriuw-suggestion-diff" aria-label={t("ai.noteChanges")}>
          {noteDiff.hunks.length === 0 ? (
            <p className="skriuw-suggestion-diff-empty">{t("ai.resultMatches")}</p>
          ) : (
            <MarkdownDiffHunks diff={noteDiff} />
          )}
        </div>
      )}

      {review !== null && showResult && review.body}

      {review !== null && settled && !showResult && failure === null && (
        <div className="skriuw-suggestion-text" data-empty="">
          <span className="text-theme-dim">{t("ai.nothingProduced")}</span>
        </div>
      )}

      {review === null &&
        noteDiff === null &&
        (run.preview.length > 0 || (settled && failure === null)) && (
          <div
            className="skriuw-suggestion-text"
            data-empty={!streaming && run.preview.length === 0 ? "" : undefined}
          >
            {showResult && isReplacement && !isRewrite ? (
              segments.map((segment, index) => (
                <span
                  key={`${index}-${segment.changed}`}
                  className={segment.changed ? "skriuw-suggestion-word" : undefined}
                >
                  {segment.text}
                </span>
              ))
            ) : (
              <>
                {streaming ? run.preview : <AiRunResultBody text={run.preview.trim()} />}
                {streaming && <span className="skriuw-suggestion-caret" aria-hidden="true" />}
                {!streaming && run.preview.length === 0 && (
                  <span className="text-theme-dim">{t("ai.nothingProduced")}</span>
                )}
              </>
            )}
          </div>
        )}

      {showResult && isPlan && plan !== null && plan.ok && (
        <fieldset className="skriuw-run-plan">
          <legend>{action.outcome === "tasks" ? t("ai.tasksToAdd") : t("ai.tagsToAdd")}</legend>
          <ul>
            {plan.items.map((item) => (
              <li key={item.key}>
                <label>
                  <Checkbox
                    checked={!excluded.has(item.key)}
                    onChange={() =>
                      setExcluded((current) => {
                        const next = new Set(current);
                        if (next.has(item.key)) {
                          next.delete(item.key);
                        } else {
                          next.add(item.key);
                        }
                        return next;
                      })
                    }
                  />
                  <span>{action.outcome === "tags" ? `#${item.text}` : item.text}</span>
                  {taskMarkers(item) !== "" && (
                    <span className="ml-2 text-theme-secondary">{taskMarkers(item)}</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {stall !== null && <p className="skriuw-run-stall">{stall}</p>}

      {(applyError ?? failure ?? planMessage) !== null && (
        <div role="alert" className="skriuw-suggestion-error">
          <span>{applyError ?? failure ?? planMessage}</span>
          {hint !== null && <span className="skriuw-run-hint">{hint}</span>}
        </div>
      )}

      {showResult && !isPlan && (
        <form
          className="border-t border-[hsl(var(--border)/0.45)] px-2.5 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            reply(replyText);
            setReplyText("");
          }}
        >
          <input
            className="w-full rounded-md border border-border bg-transparent px-2 py-1 text-[12px] text-foreground placeholder:text-theme-secondary focus-visible:border-accent-ink focus-visible:outline-none"
            aria-label={t("ai.replyLabel")}
            placeholder={t("ai.replyPlaceholder")}
            value={replyText}
            onChange={(event) => setReplyText(event.currentTarget.value)}
          />
        </form>
      )}

      <div className="skriuw-suggestion-actions">
        {showResult && isReplacement && (
          <>
            <Button className={PRIMARY_ACTION} onClick={accept}>
              {action.scope === "selection" ? t("ai.replaceSelection") : t("ai.replaceNote")}
              <KeyCaps keys={applyKeys()} />
            </Button>
            <Button className={QUIET_ACTION} onClick={insertBelow}>
              {t("ai.insertBelow")}
            </Button>
          </>
        )}
        {showResult && action.outcome === "diagram" && (
          <Button className={PRIMARY_ACTION} onClick={insertDiagram}>
            {t("ai.insertDiagram")}
            <KeyCaps keys={applyKeys()} />
          </Button>
        )}
        {showResult && action.outcome === "title" && (
          <Button className={PRIMARY_ACTION} onClick={renameFromResult}>
            {t("ai.renameNote")}
            <KeyCaps keys={applyKeys()} />
          </Button>
        )}
        {showResult && isPlan && plan !== null && plan.ok && (
          <Button
            className={PRIMARY_ACTION}
            onClick={action.outcome === "tasks" ? applyTaskPlan : applyTagPlan}
          >
            {action.outcome === "tasks"
              ? t("ai.addTasks", { count: chosen.length })
              : t("ai.addTags", { count: chosen.length })}
            <KeyCaps keys={applyKeys()} />
          </Button>
        )}
        {showResult && review !== null && review.primaryLabel !== null && (
          <Button className={PRIMARY_ACTION} onClick={applyReview}>
            {review.primaryLabel}
            <KeyCaps keys={applyKeys()} />
          </Button>
        )}
        {aiRunIsAbortable(run) && (
          <Button className={QUIET_ACTION} onClick={cancel}>
            {t("ai.stop")}
          </Button>
        )}
        {!streaming && run.preview.length > 0 && (
          <Button className={QUIET_ACTION} onClick={copyResult}>
            {copied ? t("ai.copied") : t("ai.copy")}
          </Button>
        )}
        {canRetryRun(run) && (
          <Button className={QUIET_ACTION} onClick={retry}>
            {t("ai.retry")}
          </Button>
        )}
        <Button className={`${QUIET_ACTION} skriuw-suggestion-discard`} onClick={discard}>
          {t("ai.discard")}
          <KeyCaps keys={["esc"]} />
        </Button>
      </div>
    </>,
    host,
  );
}
