import { t } from "@/shared/i18n/translate";
import type { LocalAiProgress, LocalAiRuntimeState, LocalAiStatus } from "@/contracts/ai";
import { formatByteSize } from "@/shared/format/bytes";
import { formatDuration } from "@/shared/format/duration";

export const OLLAMA_INSTALL_SOURCE_URL = "https://ollama.com/download";

const STATE_LABELS: Record<LocalAiRuntimeState, string> = {
  get not_installed() {
    return t("ai.runtimeNotInstalled");
  },
  get installed_stopped() {
    return t("ai.runtimeReady");
  },
  get starting() {
    return t("ai.runtimeStarting");
  },
  get running() {
    return t("ai.runtimeRunning");
  },
  get failed() {
    return t("ai.runtimeFailed");
  },
  get unsupported() {
    return t("ai.runtimeUnsupported");
  },
};

export function ollamaStatusLabel(status: LocalAiStatus): string {
  if (status.state === "running" && status.version) {
    return t("ai.runtimeRunningVersion", { version: status.version });
  }
  return STATE_LABELS[status.state];
}

export type OllamaRuntimeAction = "install" | "start" | "stop";

const PENDING_LABELS: Record<OllamaRuntimeAction, string> = {
  get install() {
    return t("ai.installingOllama");
  },
  get start() {
    return t("ai.startingOllama");
  },
  get stop() {
    return t("ai.stoppingOllama");
  },
};

const PENDING_DESCRIPTIONS: Record<OllamaRuntimeAction, string> = {
  get install() {
    return t("ai.downloadingRuntime");
  },
  get start() {
    return t("ai.waitingForRuntime");
  },
  get stop() {
    return t("ai.shuttingDownRuntime");
  },
};

const PENDING_BUTTON_LABELS: Record<OllamaRuntimeAction, string> = {
  get install() {
    return t("ai.installing");
  },
  get start() {
    return t("ai.starting");
  },
  get stop() {
    return t("ai.stopping");
  },
};

export function ollamaPendingLabel(action: OllamaRuntimeAction): string {
  return PENDING_LABELS[action];
}

export function ollamaPendingDescription(action: OllamaRuntimeAction): string {
  return PENDING_DESCRIPTIONS[action];
}

export function ollamaPendingButtonLabel(action: OllamaRuntimeAction): string {
  return PENDING_BUTTON_LABELS[action];
}

export function ollamaOwnershipLabel(status: LocalAiStatus): string {
  if (status.state !== "running") {
    return status.endpoint;
  }
  return status.managed ? t("ai.startedBySkriuw") : t("ai.externalOllama");
}

export function ollamaProgressText(progress: LocalAiProgress): string {
  if (progress.type === "complete") {
    return progress.operation === "install" ? t("ai.ollamaInstalled") : t("ai.modelReady");
  }
  if (progress.type === "cancelled") {
    return progress.operation === "install" ? t("ai.installCancelled") : t("ai.pullCancelled");
  }
  const bytes = progress.totalBytes
    ? t("ai.bytesProgress", {
        completed: formatByteSize(progress.completedBytes),
        total: formatByteSize(progress.totalBytes),
      })
    : progress.completedBytes > 0
      ? formatByteSize(progress.completedBytes)
      : null;
  return bytes ? `${progress.status} · ${bytes}` : progress.status;
}

export function ollamaProgressPercent(progress: LocalAiProgress | null): number | null {
  if (progress?.type !== "progress" || !progress.totalBytes || progress.totalBytes <= 0) {
    return null;
  }
  return Math.min(100, Math.round((progress.completedBytes / progress.totalBytes) * 100));
}

/**
 * Renders "{spent}/{estimated finish}" (e.g. "12s/48s") from the elapsed time
 * and the current transfer rate. Returns null until there's enough signal
 * (a nonzero byte total and at least a second of elapsed time) to estimate.
 */
export function ollamaProgressTiming(
  progress: LocalAiProgress | null,
  elapsedMs: number,
): string | null {
  if (
    progress?.type !== "progress" ||
    !progress.totalBytes ||
    progress.totalBytes <= 0 ||
    progress.completedBytes <= 0 ||
    elapsedMs < 1_000
  ) {
    return null;
  }
  const elapsedSeconds = elapsedMs / 1000;
  const rate = progress.completedBytes / elapsedSeconds;
  const remainingBytes = Math.max(0, progress.totalBytes - progress.completedBytes);
  const estimatedTotalSeconds = elapsedSeconds + remainingBytes / rate;
  return `${formatDuration(elapsedSeconds)}/${formatDuration(estimatedTotalSeconds)}`;
}

export function ollamaModelSourceUrl(model: string): string {
  const base = model.split(":")[0]?.trim();
  return base
    ? `https://ollama.com/library/${encodeURIComponent(base)}`
    : OLLAMA_INSTALL_SOURCE_URL;
}
