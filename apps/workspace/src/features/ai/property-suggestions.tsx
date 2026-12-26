import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useMemo, useState } from "react";
import type { DatabaseColumn, PropertyColumn } from "@skriuw/renderer-core/database/columns";
import type { DatabaseRow } from "@skriuw/renderer-core/database/rows";
import type { PropertyIdFactory } from "@skriuw/renderer-core/properties/types";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { AiCompletionRequest } from "@/contracts/ai";
import { AI_ACTION_RETRY_COUNT, AI_ACTION_TIMEOUT_MS } from "@/features/ai/actions/catalog";
import {
  OLLAMA_PROVIDER_ID,
  parseAiModelSelection,
  selectRawAiModelSetting,
  type AiModelSelection,
} from "@/features/ai/models/selection";
import { AiOptInGate } from "@/features/ai/opt-in-gate";
import { promptLibraryEntries, selectWorkspacePrompts } from "@/features/ai/prompts/library";
import { useAiRun } from "@/features/ai/run/use-run";
import {
  MAX_SUGGEST_CARDS,
  buildSuggestRequest,
  parseSuggestions,
  planSuggestion,
  suggestableColumns,
  type PropertySuggestion,
  type SuggestRequest,
} from "@/features/ai/suggest/properties";
import { commitOperations } from "@/store/commit";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Dialog } from "@/shared/ui/dialog";

const LOCAL_PROVIDER_IDS: readonly string[] = [OLLAMA_PROVIDER_ID, "fake"];

type Props = {
  store: RendererStore;
  rows: readonly DatabaseRow[];
  columns: readonly DatabaseColumn[];
  onClose: () => void;
};

type Decision = "accepted" | "rejected";

const legendClass = "px-1 text-[11px] text-theme-secondary";
const listClass = "m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0";
const fieldsetClass = "m-0 rounded-lg border border-border px-2.5 pt-1.5 pb-2";
const labelClass = "flex cursor-pointer items-start gap-2 text-[13px] text-foreground";

function toggled(current: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function buildCompletion(
  store: RendererStore,
  model: AiModelSelection,
  payload: string,
): AiCompletionRequest | null {
  const prompt = promptLibraryEntries(selectWorkspacePrompts(store.getState())).find(
    (entry) => entry.builtInId === "suggest-properties",
  );
  if (prompt === undefined) return null;
  return {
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
}

type ReviewProps = {
  store: RendererStore;
  suggestions: readonly PropertySuggestion[];
  skipped: number;
};

function createPropertyId(): PropertyIdFactory {
  return (kind) => `${kind}_${crypto.randomUUID()}`;
}

function shownValue(column: PropertyColumn, value: string): string {
  if (column.type !== "checkbox" || value === "") return value;
  return value === "Yes" ? t("ai.yes") : t("ai.no");
}

function SuggestionReview({ store, suggestions, skipped }: ReviewProps) {
  const t = useT();
  const [decisions, setDecisions] = useState<ReadonlyMap<string, Decision>>(() => new Map());
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(() => new Map());

  function decide(key: string, decision: Decision): void {
    setDecisions((current) => new Map(current).set(key, decision));
  }

  function accept(suggestion: PropertySuggestion): void {
    const write = planSuggestion(store.getState(), suggestion, Date.now(), createPropertyId());
    if (write.status === "refused") {
      setFailures((current) => new Map(current).set(suggestion.key, write.message));
      return;
    }
    void commitOperations(store, write.operations).catch((error) => {
      console.error("suggested value rejected", error);
      setFailures((current) => new Map(current).set(suggestion.key, t("ai.valueSaveFailed")));
    });
    decide(suggestion.key, "accepted");
  }

  const open = suggestions.filter((suggestion) => !decisions.has(suggestion.key));

  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="m-0 text-xs text-theme-secondary">
        {suggestions.length === 0
          ? t("ai.noChangesSuggested")
          : t("ai.suggestionsLeft", { open: open.length, total: suggestions.length })}
        {skipped > 0 && ` ${t("ai.suggestionsSkipped", { count: skipped })}`}
      </p>
      <ul className="m-0 flex max-h-[50dvh] list-none flex-col gap-1.5 overflow-y-auto p-0">
        {suggestions.map((suggestion) => {
          const decision = decisions.get(suggestion.key);
          const failure = failures.get(suggestion.key);
          return (
            <li key={suggestion.key} className="rounded-lg border border-border px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 text-[13px]">
                  <p className="m-0 truncate text-foreground">{suggestion.title}</p>
                  <p className="m-0 text-xs text-theme-secondary">
                    {suggestion.column.name}:{" "}
                    {shownValue(suggestion.column, suggestion.current) || t("ai.emptyValue")} →{" "}
                    <span className="text-foreground">
                      {shownValue(suggestion.column, suggestion.proposed)}
                    </span>
                  </p>
                </div>
                {decision === undefined ? (
                  <>
                    <Button
                      variant="primary"
                      aria-label={t("ai.acceptFor", {
                        property: suggestion.column.name,
                        title: suggestion.title,
                      })}
                      onClick={() => accept(suggestion)}
                    >
                      {t("ai.accept")}
                    </Button>
                    <Button
                      aria-label={t("ai.rejectFor", {
                        property: suggestion.column.name,
                        title: suggestion.title,
                      })}
                      onClick={() => decide(suggestion.key, "rejected")}
                    >
                      {t("ai.reject")}
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-theme-secondary">
                    {decision === "accepted" ? t("ai.accepted") : t("ai.rejected")}
                  </span>
                )}
              </div>
              {failure !== undefined && (
                <p role="alert" className="m-0 pt-1 text-xs text-destructive">
                  {failure}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {open.length > 1 && (
        <Button className="self-start" onClick={() => open.forEach(accept)}>
          {t("ai.acceptAll", { count: open.length })}
        </Button>
      )}
    </div>
  );
}

type FlowProps = Omit<Props, "onClose"> & { signal: AbortSignal };

function SuggestionFlow({ store, rows, columns, signal }: FlowProps) {
  const t = useT();
  const rawModel = useRendererSelector(store, selectRawAiModelSetting);
  const model = useMemo(() => parseAiModelSelection(rawModel), [rawModel]);
  const { run, fire, cancel } = useAiRun(signal, { origin: "database:suggest-properties" });
  const [chosenNotes, setChosenNotes] = useState<ReadonlySet<string>>(() => new Set());
  const [chosenColumns, setChosenColumns] = useState<ReadonlySet<string>>(() => new Set());
  const [showPayload, setShowPayload] = useState(false);
  const [sent, setSent] = useState<SuggestRequest | null>(null);

  const openRows = rows.filter((row) => !row.locked);
  const choices: PropertyColumn[] = suggestableColumns(columns);
  const built = buildSuggestRequest(
    store.getState(),
    openRows.filter((row) => chosenNotes.has(row.noteId)),
    choices.filter((column) => chosenColumns.has(column.key)),
  );
  const parsed = useMemo(
    () =>
      run.phase === "done" && sent !== null
        ? parseSuggestions(run.preview, sent, store.getState())
        : null,
    [run.phase, run.preview, sent, store],
  );

  function start(): void {
    if (!built.ok || model === null) return;
    const request = buildCompletion(store, model, built.request.payload);
    if (request === null) return;
    setSent(built.request);
    fire(request);
  }

  if (choices.length === 0) {
    return <p className="m-0 text-[13px] text-theme-secondary">{t("ai.noFillableProperty")}</p>;
  }

  if (sent !== null) {
    if (run.phase === "streaming" || run.phase === "composing") {
      return (
        <div className="flex flex-col items-start gap-2">
          <p role="status" className="m-0 text-[13px] text-theme-secondary">
            {run.preview.length > 0
              ? t("ai.readingNotesProgress", {
                  count: sent.cards.length,
                  characters: run.preview.length,
                })
              : t("ai.readingNotes", { count: sent.cards.length })}
          </p>
          <Button
            onClick={() => {
              cancel();
              setSent(null);
            }}
          >
            {t("ai.stop")}
          </Button>
        </div>
      );
    }
    const failure =
      run.phase === "error"
        ? (run.error?.message ?? t("ai.providerStopped"))
        : run.phase === "timeout"
          ? t("ai.requestTimedOut")
          : run.phase === "cancelled"
            ? t("ai.requestStopped")
            : parsed !== null && !parsed.ok
              ? parsed.message
              : null;
    return (
      <div className="flex flex-col items-start gap-2">
        {failure !== null && (
          <p role="alert" className="m-0 text-[13px] text-destructive">
            {failure}
          </p>
        )}
        {parsed !== null && parsed.ok && (
          <div className="self-stretch">
            <SuggestionReview
              store={store}
              suggestions={parsed.suggestions}
              skipped={parsed.skipped}
            />
          </div>
        )}
        <Button onClick={() => setSent(null)}>{t("ai.chooseAgain")}</Button>
      </div>
    );
  }

  const allChosen = openRows.length > 0 && openRows.every((row) => chosenNotes.has(row.noteId));
  const sentNames = built.ok ? built.request.cards.map((card) => card.title).join(", ") : null;

  return (
    <div className="flex flex-col gap-3">
      <fieldset className={fieldsetClass}>
        <legend className={legendClass}>{t("ai.propertiesToFill")}</legend>
        <ul className={listClass}>
          {choices.map((column) => (
            <li key={column.key}>
              <label className={labelClass}>
                <Checkbox
                  checked={chosenColumns.has(column.key)}
                  onChange={() => setChosenColumns((current) => toggled(current, column.key))}
                />
                <span>{column.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <fieldset className={fieldsetClass}>
        <legend className={legendClass}>{t("ai.notesAtMost", { max: MAX_SUGGEST_CARDS })}</legend>
        {openRows.length <= MAX_SUGGEST_CARDS && openRows.length > 1 && (
          <label className={`${labelClass} pb-1`}>
            <Checkbox
              checked={allChosen}
              onChange={() =>
                setChosenNotes(allChosen ? new Set() : new Set(openRows.map((row) => row.noteId)))
              }
            />
            <span>{t("ai.allCount", { count: openRows.length })}</span>
          </label>
        )}
        <ul className={listClass}>
          {openRows.map((row) => (
            <li key={row.noteId}>
              <label className={labelClass}>
                <Checkbox
                  checked={chosenNotes.has(row.noteId)}
                  onChange={() => setChosenNotes((current) => toggled(current, row.noteId))}
                />
                <span className="min-w-0 truncate">{row.title}</span>
              </label>
            </li>
          ))}
        </ul>
        {openRows.length < rows.length && (
          <p className="m-0 pt-1 text-[11px] text-theme-dim">{t("ai.lockedStayOut")}</p>
        )}
      </fieldset>
      {sentNames !== null && (
        <p className="m-0 text-xs text-theme-secondary">{t("ai.sends", { names: sentNames })}</p>
      )}
      {built.ok && (
        <button
          type="button"
          aria-expanded={showPayload}
          className="self-start rounded-[3px] px-1 py-0.5 text-[11px] text-theme-secondary underline underline-offset-2 hover:text-foreground focus-visible:bg-foreground/14 focus-visible:text-foreground"
          onClick={() => setShowPayload((open) => !open)}
        >
          {showPayload ? t("ai.hideSending") : t("ai.showSending")}
        </button>
      )}
      {built.ok && showPayload && (
        <pre
          aria-label={t("ai.requestPreview")}
          className="m-0 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11.5px] text-foreground/85 [overflow-wrap:anywhere]"
        >
          {built.request.payload}
        </pre>
      )}
      {!built.ok && <p className="m-0 text-xs text-theme-secondary">{built.message}</p>}
      <div className="flex items-center gap-2">
        <Button variant="primary" disabled={!built.ok || model === null} onClick={start}>
          {t("ai.suggestValues")}
        </Button>
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
          {model === null
            ? t("ai.noModelChosen")
            : t(LOCAL_PROVIDER_IDS.includes(model.providerId) ? "ai.onDevice" : "ai.leavesDevice", {
                model: `${model.providerId} · ${model.modelId}`,
              })}
        </span>
      </div>
    </div>
  );
}

export function PropertySuggestionsDialog({ store, rows, columns, onClose }: Props) {
  const t = useT();
  return (
    <Dialog
      open
      title={t("ai.suggestTitle")}
      className="w-[min(520px,calc(100vw-24px))]"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="px-4 pt-1 pb-4">
        <AiOptInGate store={store}>
          {(signal) => (
            <SuggestionFlow store={store} rows={rows} columns={columns} signal={signal} />
          )}
        </AiOptInGate>
      </div>
    </Dialog>
  );
}
