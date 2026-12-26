import { t } from "@/shared/i18n/translate";
import { useEffect, useSyncExternalStore } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { RemoteAiModelDirectory, RemoteAiSourceRefresh } from "@/contracts/ai";
import { readAiModelSelection, type AiModelSelection } from "@/features/ai/models/selection";
import { setAiModelSelection } from "@/features/ai/models/set-selection";
import { refreshRemoteAiSources } from "@/features/ai/providers/remote/bridge";
import {
  availableRemoteModel,
  remoteAiErrorMessage,
  remoteAiModelsFor,
} from "@/features/ai/providers/remote/model";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { scheduleIdle } from "@/shared/scheduling/idle";
import { showToast } from "@/shared/ui/toast";

const SETTLE_DELAY_MS = 10_000;
const IDLE_TIMEOUT_MS = 5_000;
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1_000;

export type RemoteSourceStatus = {
  catalogCheckedAtMs: number | null;
  errors: readonly string[];
};

let status: RemoteSourceStatus | null = null;
const listeners = new Set<() => void>();

function publish(next: RemoteSourceStatus): void {
  status = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readStatus(): RemoteSourceStatus | null {
  return status;
}

/**
 * @name useRemoteSourceStatus
 * @description The outcome of this session's last background refresh, or null
 * before one.
 *
 * @example
 * const status = useRemoteSourceStatus();
 */
export function useRemoteSourceStatus(): RemoteSourceStatus | null {
  return useSyncExternalStore(subscribe, readStatus, readStatus);
}

/**
 * @name removedModelFallback
 * @description The provider's default when the selected model is no longer in
 * a directory that still offers others from that provider, or null when the
 * selection stands.
 *
 * @example
 * const fallback = removedModelFallback(selection, directory);
 */
export function removedModelFallback(
  selection: AiModelSelection | null,
  directory: RemoteAiModelDirectory,
): AiModelSelection | null {
  if (selection === null) return null;
  const offered = remoteAiModelsFor(directory, selection.providerId);
  const modelId = availableRemoteModel(selection.modelId, offered);
  return modelId === null || modelId === selection.modelId
    ? null
    : { providerId: selection.providerId, modelId };
}

function apply(store: RendererStore, result: RemoteAiSourceRefresh): void {
  publish({
    catalogCheckedAtMs: result.catalogCheckedAtMs,
    errors: [
      ...(result.catalogError === null ? [] : [result.catalogError]),
      ...result.providerErrors.map((error) => `${error.providerId}: ${error.message}`),
    ],
  });
  const selection = readAiModelSelection(store.getState().settings);
  const fallback = removedModelFallback(selection, result.directory);
  if (selection === null || fallback === null) return;
  setAiModelSelection(store, fallback);
  showToast({
    message: t("ai.modelRemoved", { model: selection.modelId }),
    description: t("ai.modelFallback", { model: fallback.modelId }),
  });
}

/**
 * @name startRemoteSourceRefresh
 * @description Refreshes the served catalog and provider listings once the app
 * has settled and then daily, until the signal of the AI opt-in gate aborts.
 * Nothing here runs on startup or navigation.
 *
 * @example
 * useEffect(() => startRemoteSourceRefresh(store, signal), [store, signal]);
 */
export function startRemoteSourceRefresh(
  store: RendererStore,
  signal: AbortSignal,
  refresh: () => Promise<RemoteAiSourceRefresh> = refreshRemoteAiSources,
): () => void {
  function run(): void {
    if (signal.aborted) return;
    refresh().then(
      (result) => {
        if (!signal.aborted) apply(store, result);
      },
      (reason) => {
        if (signal.aborted) return;
        publish({
          catalogCheckedAtMs: status?.catalogCheckedAtMs ?? null,
          errors: [remoteAiErrorMessage(reason)],
        });
      },
    );
  }
  let cancelIdle: (() => void) | null = null;
  const settle = setTimeout(() => {
    cancelIdle = scheduleIdle(run, IDLE_TIMEOUT_MS);
  }, SETTLE_DELAY_MS);
  const daily = setInterval(run, REFRESH_INTERVAL_MS);
  return () => {
    clearTimeout(settle);
    clearInterval(daily);
    cancelIdle?.();
  };
}

type Props = {
  store: RendererStore;
  signal: AbortSignal;
};

export function RemoteSourceRefresher({ store, signal }: Props) {
  useEffect(() => {
    if (!hasTauriRuntime()) return;
    return startRemoteSourceRefresh(store, signal);
  }, [store, signal]);
  return null;
}
