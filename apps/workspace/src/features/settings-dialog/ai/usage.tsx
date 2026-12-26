import { useT } from "@/shared/i18n/use-t";
import { useEffect, useMemo, useState } from "react";
import type {
  AiHistorySettings,
  AiHistoryView,
  AiRunFilter,
  AiRunRecord,
  AiRunState,
} from "@/contracts/ai";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import { stagePlaygroundPrefill } from "@/features/ai/prompts";
import {
  USAGE_PERIODS,
  clearAiRunHistory,
  decodeModelFilter,
  formatCostMicros,
  formatDuration,
  formatRunTimestamp,
  formatTokens,
  loadAiHistory,
  runFilterOptions,
  runStateLabel,
  runTokenSummary,
  saveAiHistorySettings,
  tokenSourceNote,
  usageByModel,
  usagePeriodStart,
  usageTotals,
  type UsagePeriod,
} from "@/features/ai/usage";
import { cn } from "@skriuw/shared/helpers/cn";
import { Select } from "@/shared/ui/select";
import {
  settingsButton,
  settingsButtonDanger,
  settingsGroupHint,
  settingsRow,
  settingsRowDescription,
  settingsRowLabel,
  settingsToggleInput,
} from "@/shared/ui/settings-controls";

type Props = {
  signal: AbortSignal;
};

const RUN_STATES: readonly AiRunState[] = ["done", "cancelled", "timed_out", "failed"];
const ALL = "all";

const selectClass =
  "min-h-[28px] rounded-lg border border-border bg-background px-2 py-[3px] text-xs text-foreground outline-none transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-theme-btn-outline focus-visible:border-ring";
const statTileClass = "rounded-lg border border-border/60 bg-card/30 px-3 py-2";
const statValueClass = "mt-0.5 block text-[15px] font-[620] tabular-nums text-foreground";
const statLabelClass = "text-[10.5px] text-theme-dim";

function errorMessage(reason: unknown): string {
  if (typeof reason === "object" && reason !== null && "message" in reason) {
    return String((reason as { message: unknown }).message);
  }
  return String(reason);
}

export function AiUsagePanel({ signal }: Props) {
  const t = useT();
  const [period, setPeriod] = useState<UsagePeriod>("30d");
  const [providerFilter, setProviderFilter] = useState(ALL);
  const [modelFilter, setModelFilter] = useState(ALL);
  const [stateFilter, setStateFilter] = useState<AiRunState | typeof ALL>(ALL);
  const [view, setView] = useState<AiHistoryView | null>(null);
  const [openRun, setOpenRun] = useState<AiRunRecord | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const filter = useMemo<AiRunFilter>(() => {
    const model = modelFilter === ALL ? null : decodeModelFilter(modelFilter);
    return {
      providerId: model?.providerId ?? (providerFilter === ALL ? null : providerFilter),
      modelId: model?.modelId ?? null,
      state: stateFilter === ALL ? null : stateFilter,
      limit: 50,
    };
  }, [modelFilter, providerFilter, stateFilter]);

  useEffect(() => {
    let active = true;
    const sinceMs = usagePeriodStart(period, Date.now());
    void loadAiHistory(filter, sinceMs)
      .then((history) => {
        if (!active || signal.aborted) return;
        setView(history);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!active || signal.aborted) return;
        setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [filter, period, reloads, signal]);

  const aggregates = view?.aggregates ?? [];
  const totals = useMemo(() => usageTotals(aggregates), [aggregates]);
  const models = useMemo(() => usageByModel(aggregates), [aggregates]);
  const options = useMemo(() => runFilterOptions(aggregates), [aggregates]);
  const totalsNote = tokenSourceNote(totals.estimated);
  const settings = view?.settings ?? null;

  async function applySettings(next: AiHistorySettings): Promise<void> {
    setBusy(true);
    try {
      await saveAiHistorySettings(next);
      if (!signal.aborted) {
        setError(null);
        setReloads((count) => count + 1);
      }
    } catch (reason) {
      if (!signal.aborted) setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function clearHistory(): Promise<void> {
    if (!clearArmed) {
      setClearArmed(true);
      return;
    }
    setBusy(true);
    try {
      await clearAiRunHistory();
      if (!signal.aborted) {
        setClearArmed(false);
        setOpenRun(null);
        setError(null);
        setReloads((count) => count + 1);
      }
    } catch (reason) {
      if (!signal.aborted) setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function rerunInPlayground(run: AiRunRecord): void {
    if (!run.prompts) return;
    stagePlaygroundPrefill({
      selection: { providerId: run.providerId, modelId: run.modelId },
      systemPrompt: run.prompts.systemPrompt,
      userPrompt: run.prompts.userPrompt,
    });
    window.location.hash = appRouteHash("prompt-playground");
  }

  return (
    <section aria-label={t("settingsAi.aiUsage")} className="py-2">
      <p className={settingsGroupHint}>{t("settingsAi.everyAiRunThisDeviceMade")}</p>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select
          label={t("settingsAi.usagePeriod")}
          prefix={t("settingsAi.period")}
          value={period}
          options={USAGE_PERIODS}
          onChange={setPeriod}
          align="start"
        />
      </div>

      <div className="mb-2 grid grid-cols-4 gap-2 max-[560px]:grid-cols-2">
        <div className={statTileClass}>
          <span className={statLabelClass}>{t("settingsAi.runs")}</span>
          <span className={statValueClass}>{formatTokens(totals.runs)}</span>
        </div>
        <div className={statTileClass}>
          <span className={statLabelClass}>{t("settingsAi.inputTokens")}</span>
          <span className={statValueClass}>{formatTokens(totals.inputTokens)}</span>
        </div>
        <div className={statTileClass}>
          <span className={statLabelClass}>{t("settingsAi.outputTokens")}</span>
          <span className={statValueClass}>{formatTokens(totals.outputTokens)}</span>
        </div>
        <div className={statTileClass}>
          <span className={statLabelClass}>{t("settingsAi.remoteCost")}</span>
          <span className={statValueClass}>{formatCostMicros(totals.costMicros)}</span>
        </div>
      </div>
      {totalsNote ? <p className="mb-2 text-[11px] text-theme-secondary">{totalsNote}</p> : null}
      {view?.pricingAsOf ? (
        <p className="mb-3 text-[11px] text-theme-secondary">
          {t("settingsAi.costIsCalculatedFromTheCatalogue")}
          {view.pricingAsOf}
          {t("settingsAi.NotFromAProviderInvoice")}
        </p>
      ) : null}

      {models.length > 0 ? (
        <div className="mb-4 overflow-x-auto">
          <table className="w-full min-w-[420px] border-collapse text-[12px]">
            <thead>
              <tr className="text-left text-[10.5px] text-theme-dim">
                <th className="py-1 pr-2 font-medium">{t("settingsAi.model")}</th>
                <th className="py-1 pr-2 text-right font-medium">{t("settingsAi.runs")}</th>
                <th className="py-1 pr-2 text-right font-medium">{t("settingsAi.tokens")}</th>
                <th className="py-1 text-right font-medium">{t("settingsAi.cost")}</th>
              </tr>
            </thead>
            <tbody>
              {models.map((row) => (
                <tr key={row.key} className="border-t border-[hsl(var(--border)/0.5)]">
                  <td className="py-1.5 pr-2">
                    {row.providerId} · {row.modelId}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{row.runs}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {row.estimated ? "~" : ""}
                    {formatTokens(row.inputTokens + row.outputTokens)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {row.estimated ? "~" : ""}
                    {formatCostMicros(row.costMicros)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Select
          label={t("settingsAi.filterByProvider")}
          prefix={t("settingsAi.provider")}
          value={providerFilter}
          options={[{ value: ALL, label: t("settingsAi.allProviders") }, ...options.providers]}
          onChange={(value) => {
            setProviderFilter(value);
            setModelFilter(ALL);
          }}
          align="start"
        />
        <Select
          label={t("settingsAi.filterByModel")}
          prefix={t("settingsAi.model")}
          value={modelFilter}
          options={[{ value: ALL, label: t("settingsAi.allModels") }, ...options.models]}
          onChange={setModelFilter}
          align="start"
        />
        <Select
          label={t("settingsAi.filterByState")}
          prefix={t("settingsAi.state")}
          value={stateFilter}
          options={[
            { value: ALL, label: t("settingsAi.allStates") },
            ...RUN_STATES.map((state) => ({ value: state, label: runStateLabel(state) })),
          ]}
          onChange={(value) => setStateFilter(value as AiRunState | typeof ALL)}
          align="start"
        />
      </div>

      {view === null ? (
        <p className="text-[12px] text-theme-secondary">{t("settingsAi.loadingUsage")}</p>
      ) : view.runs.length === 0 ? (
        <p className="text-[12px] text-theme-secondary">
          {t("settingsAi.noRunsRecordedForThisPeriod")}
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {view.runs.map((run) => (
            <li key={run.runId} className={cn(settingsRow, "items-start")}>
              <span className={settingsRowLabel}>
                <span className="text-[12.5px]">
                  {run.providerId} · {run.modelId}
                </span>
                <span className={settingsRowDescription}>
                  {formatRunTimestamp(run.startedAtMs)} · {runStateLabel(run.state)} ·{" "}
                  {formatDuration(run.durationMs)} · {runTokenSummary(run)}
                  {run.costMicros ? ` · ${formatCostMicros(run.costMicros)}` : ""}
                  {run.prompts ? "" : t("settingsAi.PromptNotRetained")}
                </span>
              </span>
              <button
                type="button"
                className={settingsButton}
                aria-expanded={openRun?.runId === run.runId}
                onClick={() => setOpenRun((current) => (current?.runId === run.runId ? null : run))}
              >
                {openRun?.runId === run.runId ? t("settingsAi.close") : t("settingsAi.open")}
              </button>
            </li>
          ))}
        </ul>
      )}

      {openRun ? (
        <div className="mt-3 rounded-lg border border-border/60 bg-card/30 p-3">
          <h3 className="m-0 text-[12.5px] font-[620]">
            {t("settingsAi.runPrefix")}
            {openRun.runId}
          </h3>
          <p className="mt-1 text-[11px] text-theme-secondary">
            {formatRunTimestamp(openRun.startedAtMs)}
            {t("settingsAi.originPrefix")}
            {openRun.origin} · {runStateLabel(openRun.state)}
            {openRun.errorCategory ? ` (${openRun.errorCategory})` : ""} ·{" "}
            {formatDuration(openRun.durationMs)}
          </p>
          <p className="mt-1 text-[11px] text-theme-secondary">
            {runTokenSummary(openRun)}
            {t("settingsAi.tokensSuffix")}{" "}
            {openRun.costMicros === null || openRun.costMicros === undefined
              ? t("settingsAi.noCataloguePriceForThisModel")
              : formatCostMicros(openRun.costMicros)}
          </p>
          {openRun.tokens.source === "estimated" ? (
            <p className="mt-1 text-[11px] text-theme-secondary">{tokenSourceNote(true)}</p>
          ) : null}
          {openRun.prompts ? (
            <>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-theme-deep p-2 font-mono text-[11.5px]">
                {openRun.prompts.systemPrompt || t("settingsAi.noSystemPrompt")}
              </pre>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-theme-deep p-2 font-mono text-[11.5px]">
                {openRun.prompts.userPrompt}
              </pre>
              <button
                type="button"
                className={cn(settingsButton, "mt-2")}
                onClick={() => rerunInPlayground(openRun)}
              >
                {t("settingsAi.rerunInPlayground")}
              </button>
            </>
          ) : (
            <p className="mt-2 text-[11px] text-theme-secondary">
              {t("settingsAi.promptTextWasNotRetainedFor")}
            </p>
          )}
        </div>
      ) : null}

      {settings ? (
        <>
          <label className={cn(settingsRow, "mt-3 cursor-pointer")}>
            <span className={settingsRowLabel}>
              {t("settingsAi.keepPromptText")}
              <span className={settingsRowDescription}>
                {t("settingsAi.offRecordsOnlyMetadataProviderModel")}
              </span>
            </span>
            <input
              type="checkbox"
              data-directional-focus
              className={settingsToggleInput}
              checked={settings.retainPrompts}
              disabled={busy}
              onChange={(event) =>
                void applySettings({
                  ...settings,
                  retainPrompts: event.currentTarget.checked,
                })
              }
            />
          </label>
          <div className={settingsRow}>
            <span className={settingsRowLabel}>
              {t("settingsAi.retention")}
              <span className={settingsRowDescription}>
                {t("settingsAi.olderRunsAndRunsBeyondThe")}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-theme-secondary">
                {t("settingsAi.runs")}
                <input
                  aria-label={t("settingsAi.maximumStoredRuns")}
                  className={selectClass}
                  inputMode="numeric"
                  size={5}
                  defaultValue={settings.retention.maxRuns}
                  disabled={busy}
                  onBlur={(event) => {
                    const maxRuns = Number(event.currentTarget.value.trim());
                    if (!Number.isFinite(maxRuns) || maxRuns === settings.retention.maxRuns) {
                      return;
                    }
                    void applySettings({
                      ...settings,
                      retention: { ...settings.retention, maxRuns: Math.round(maxRuns) },
                    });
                  }}
                />
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-theme-secondary">
                {t("settingsAi.days")}
                <input
                  aria-label={t("settingsAi.maximumRunAgeInDays")}
                  className={selectClass}
                  inputMode="numeric"
                  size={5}
                  defaultValue={settings.retention.maxAgeDays}
                  disabled={busy}
                  onBlur={(event) => {
                    const maxAgeDays = Number(event.currentTarget.value.trim());
                    if (
                      !Number.isFinite(maxAgeDays) ||
                      maxAgeDays === settings.retention.maxAgeDays
                    ) {
                      return;
                    }
                    void applySettings({
                      ...settings,
                      retention: {
                        ...settings.retention,
                        maxAgeDays: Math.round(maxAgeDays),
                      },
                    });
                  }}
                />
              </label>
            </span>
          </div>
          <div className={settingsRow}>
            <span className={settingsRowLabel}>
              {t("settingsAi.clearHistory")}
              <span className={settingsRowDescription}>
                {t("settingsAi.deletesEveryRecordedRunAndIts")}
              </span>
            </span>
            <button
              type="button"
              className={cn(settingsButton, settingsButtonDanger)}
              disabled={busy}
              onClick={() => void clearHistory()}
              onBlur={() => setClearArmed(false)}
            >
              {clearArmed ? t("settingsAi.deleteEveryRun") : t("settingsAi.clearHistory")}
            </button>
          </div>
        </>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
