import { t } from "@/shared/i18n/translate";
import type {
  LocalAiModel,
  LocalAiStatus,
  RemoteAiModelDirectory,
  RemoteAiProviderState,
} from "@/contracts/ai";
import { formatByteSize } from "@/shared/format/bytes";
import { OLLAMA_MODEL_CATALOG } from "../providers/ollama/catalog";
import {
  remoteAiCanComplete,
  remoteAiConsentIsCurrent,
  remoteAiModelSummary,
  remoteAiModelsFor,
} from "../providers/remote/model";
import { OLLAMA_PROVIDER_ID, OLLAMA_PROVIDER_LABEL, type AiModelSelection } from "./selection";

export type AiModelOption = {
  providerId: string;
  modelId: string;
  label: string;
  detail: string | null;
  available: boolean;
  disabledReason: string | null;
};

export type AiProviderGroup = {
  providerId: string;
  label: string;
  options: AiModelOption[];
};

export type AiModelInventory = {
  ollamaStatus: LocalAiStatus | null;
  ollamaModels: readonly LocalAiModel[];
  remoteProviders: readonly RemoteAiProviderState[];
  remoteModels: RemoteAiModelDirectory | null;
};

const OLLAMA_UNAVAILABLE_REASONS: Record<string, string> = {
  get not_installed() {
    return t("ai.ollamaNotInstalled");
  },
  get installed_stopped() {
    return t("ai.ollamaNotRunning");
  },
  get starting() {
    return t("ai.ollamaStillStarting");
  },
  running: "",
  get failed() {
    return t("ai.ollamaStoppedUnexpectedly");
  },
  get unsupported() {
    return t("ai.ollamaManualInstall");
  },
};

function ollamaRuntimeReason(status: LocalAiStatus | null): string | null {
  if (status === null) {
    return t("ai.checkingOllama");
  }
  if (status.state === "running") {
    return null;
  }
  return OLLAMA_UNAVAILABLE_REASONS[status.state] ?? t("ai.ollamaUnavailable");
}

function installedModelDetail(model: LocalAiModel): string {
  return model.parameterSize
    ? `${formatByteSize(model.sizeBytes)} · ${model.parameterSize}`
    : formatByteSize(model.sizeBytes);
}

function ollamaGroup(
  status: LocalAiStatus | null,
  models: readonly LocalAiModel[],
): AiProviderGroup {
  const runtimeReason = ollamaRuntimeReason(status);
  const options: AiModelOption[] = models.map((model) => ({
    providerId: OLLAMA_PROVIDER_ID,
    modelId: model.name,
    label: model.name,
    detail: installedModelDetail(model),
    available: runtimeReason === null,
    disabledReason: runtimeReason,
  }));
  const installed = new Set(models.map((model) => model.name));
  for (const entry of OLLAMA_MODEL_CATALOG) {
    if (installed.has(entry.id)) {
      continue;
    }
    options.push({
      providerId: OLLAMA_PROVIDER_ID,
      modelId: entry.id,
      label: entry.label,
      detail: entry.approxSize,
      available: false,
      disabledReason: runtimeReason ?? t("ai.pullInSettings"),
    });
  }
  return { providerId: OLLAMA_PROVIDER_ID, label: OLLAMA_PROVIDER_LABEL, options };
}

function remoteProviderReason(provider: RemoteAiProviderState): string | null {
  if (!provider.keyTier) {
    return t("ai.noApiKey");
  }
  if (!remoteAiConsentIsCurrent(provider)) {
    return provider.acceptedDisclosureVersion == null
      ? t("ai.disclosureNotAccepted")
      : t("ai.disclosureChanged");
  }
  return null;
}

function remoteGroup(
  provider: RemoteAiProviderState,
  models: RemoteAiModelDirectory | null,
): AiProviderGroup {
  const available = remoteAiCanComplete(provider);
  const reason = available ? null : remoteProviderReason(provider);
  const options = remoteAiModelsFor(models, provider.providerId).map((model) => ({
    providerId: provider.providerId,
    modelId: model.modelId,
    label: model.label,
    detail: remoteAiModelSummary(model),
    available,
    disabledReason: reason,
  }));
  return { providerId: provider.providerId, label: provider.label, options };
}

export function aiModelGroups(inventory: AiModelInventory): AiProviderGroup[] {
  const groups = [ollamaGroup(inventory.ollamaStatus, inventory.ollamaModels)];
  for (const provider of inventory.remoteProviders) {
    const group = remoteGroup(provider, inventory.remoteModels);
    if (group.options.length > 0) {
      groups.push(group);
    }
  }
  return groups;
}

export function anyAiModelAvailable(groups: readonly AiProviderGroup[]): boolean {
  return groups.some((group) => group.options.some((option) => option.available));
}

export function aiModelOptionFor(
  groups: readonly AiProviderGroup[],
  selection: AiModelSelection | null,
): AiModelOption | null {
  if (selection === null) {
    return null;
  }
  for (const group of groups) {
    for (const option of group.options) {
      if (option.providerId === selection.providerId && option.modelId === selection.modelId) {
        return option;
      }
    }
  }
  return null;
}

export function describeAiSelection(
  groups: readonly AiProviderGroup[],
  selection: AiModelSelection | null,
): string {
  if (selection === null) {
    return t("ai.noDefaultModel");
  }
  const group = groups.find((candidate) => candidate.providerId === selection.providerId);
  const option = aiModelOptionFor(groups, selection);
  const providerLabel = group?.label ?? selection.providerId;
  const modelLabel = option?.label ?? selection.modelId;
  return `${providerLabel} · ${modelLabel}`;
}
