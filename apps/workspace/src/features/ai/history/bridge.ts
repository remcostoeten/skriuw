import type { AiHistorySettings, AiHistoryView, AiRunFilter } from "@/contracts/ai";
import { invoke, requireDesktopRuntime } from "@/platform/runtime/runtime";
import { t } from "@/shared/i18n/translate";

export function loadAiHistory(filter: AiRunFilter, sinceMs: number): Promise<AiHistoryView> {
  requireDesktopRuntime(t("shared.capabilityAiUsageHistory"));
  return invoke<AiHistoryView>("ai_run_history", { filter, sinceMs });
}

export function saveAiHistorySettings(settings: AiHistorySettings): Promise<AiHistorySettings> {
  requireDesktopRuntime(t("shared.capabilityAiUsageHistory"));
  return invoke<AiHistorySettings>("set_ai_history_settings", { settings });
}

export function clearAiRunHistory(): Promise<number> {
  requireDesktopRuntime(t("shared.capabilityAiUsageHistory"));
  return invoke<number>("clear_ai_run_history");
}
