import { t } from "@/shared/i18n/translate";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { AiUsageAggregate } from "@/contracts/ai";
import { showToast } from "@/shared/ui/toast";
import { updateSettings } from "@/store/settings";
import { loadAiHistory } from "./history/bridge";
import { formatCostMicros, usagePeriodStart, usageTotals } from "./history/usage-model";

const SPEND_LIMITS_SETTING = "aiSpendLimits";

function storedLimits(settings: WorkspaceSettings) {
  return new Map(Object.entries(Object(settings[SPEND_LIMITS_SETTING])));
}

/**
 * @name spendLimit
 * @description The amount in dollars the owner wants to be warned at for one
 * provider over 30 days, or null when none is set.
 *
 * @example
 * spendLimit(store.getState().settings, "openai");
 */
export function spendLimit(settings: WorkspaceSettings, providerId: string): number | null {
  const limit = Number(storedLimits(settings).get(providerId));
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

/**
 * @name setSpendLimit
 * @description Stores or, with null, removes the warning amount of one provider.
 *
 * @example
 * setSpendLimit(store, "openai", 5);
 */
export function setSpendLimit(
  store: RendererStore,
  providerId: string,
  dollars: number | null,
): void {
  const settings = store.getState().settings;
  const limits = storedLimits(settings);
  if (dollars !== null && dollars > 0) limits.set(providerId, dollars);
  else limits.delete(providerId);
  updateSettings(store, { ...settings, [SPEND_LIMITS_SETTING]: Object.fromEntries(limits) });
}

/**
 * @name spendWarning
 * @description The warning for a provider whose recorded cost has reached its
 * limit, or null while it is under.
 *
 * @example
 * spendWarning(5, view.aggregates, "openai");
 */
export function spendWarning(
  limitDollars: number,
  aggregates: readonly AiUsageAggregate[],
  providerId: string,
): string | null {
  const { costMicros, estimated } = usageTotals(
    aggregates.filter((bucket) => bucket.providerId === providerId),
  );
  if (costMicros < limitDollars * 1_000_000) return null;
  return t(estimated ? "ai.spendWarningEstimated" : "ai.spendWarning", {
    spent: formatCostMicros(costMicros),
    provider: providerId,
    limit: limitDollars,
  });
}

/** Warns before a run once the provider's limit is reached. The run still goes ahead. */
export async function warnOverSpendLimit(store: RendererStore, providerId: string): Promise<void> {
  const limit = spendLimit(store.getState().settings, providerId);
  if (limit === null) return;
  const view = await loadAiHistory({ providerId }, usagePeriodStart("30d", Date.now()));
  const warning = spendWarning(limit, view.aggregates, providerId);
  if (warning) showToast({ message: warning });
}
