import { t } from "@/shared/i18n/translate";
import type {
  AiProviderError,
  AiRecoveryAction,
  CredentialVaultDetection,
  CredentialVaultState,
  RemoteAiModelDirectory,
  RemoteAiModelListing,
  RemoteAiProviderState,
} from "@/contracts/ai";

const KEY_TIER_LABELS = {
  get vault() {
    return t("ai.keyInKeyring");
  },
  get "session-only"() {
    return t("ai.keyForSession");
  },
} as const;

const VAULT_MESSAGES: Record<CredentialVaultState, string | null> = {
  "vault-ok": null,
  "vault-no-collection": null,
  get "vault-locked"() {
    return t("ai.vaultLocked");
  },
  get "vault-absent"() {
    return t("ai.vaultAbsent");
  },
  get "vault-blocked"() {
    return t("ai.vaultBlocked");
  },
};

const RECOVERY_HINTS: Record<AiRecoveryAction, string | null> = {
  get configure_credential() {
    return t("ai.providerCheckKey");
  },
  get retry() {
    return t("ai.providerTryAgain");
  },
  get choose_different_model() {
    return t("ai.providerChooseModel");
  },
  get check_provider_status() {
    return t("ai.providerCheckStatus");
  },
  get reduce_request() {
    return t("ai.providerReduce");
  },
  get contact_provider() {
    return t("ai.providerAddCredit");
  },
  none: null,
};

export type ProviderAccountLink = { label: string; url: string };

const PROVIDER_ACCOUNT_LINKS: ReadonlyMap<string, readonly ProviderAccountLink[]> = new Map([
  [
    "gemini",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://aistudio.google.com/apikey",
      },
    ],
  ],
  [
    "groq",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://console.groq.com/keys",
      },
      {
        get label() {
          return t("ai.billing");
        },
        url: "https://console.groq.com/settings/billing",
      },
    ],
  ],
  [
    "deepseek",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://platform.deepseek.com/api_keys",
      },
      {
        get label() {
          return t("ai.topUp");
        },
        url: "https://platform.deepseek.com/top_up",
      },
    ],
  ],
  [
    "moonshot",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://platform.kimi.ai/console/api-keys",
      },
      {
        get label() {
          return t("ai.topUp");
        },
        url: "https://platform.kimi.ai/console/pay",
      },
    ],
  ],
  [
    "zai",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://z.ai/manage-apikey/apikey-list",
      },
      {
        get label() {
          return t("ai.billing");
        },
        url: "https://z.ai/manage-apikey/billing",
      },
    ],
  ],
  [
    "dashscope",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key",
      },
      {
        get label() {
          return t("ai.billing");
        },
        url: "https://usercenter2-intl.aliyun.com/billing",
      },
    ],
  ],
  [
    "aimlapi",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://aimlapi.com/app/keys",
      },
      {
        get label() {
          return t("ai.topUp");
        },
        url: "https://aimlapi.com/app/billing",
      },
    ],
  ],
  [
    "anthropic",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://console.anthropic.com/settings/keys",
      },
      {
        get label() {
          return t("ai.billing");
        },
        url: "https://console.anthropic.com/settings/billing",
      },
    ],
  ],
  [
    "openai",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://platform.openai.com/api-keys",
      },
      {
        get label() {
          return t("ai.billing");
        },
        url: "https://platform.openai.com/settings/organization/billing",
      },
    ],
  ],
  [
    "openrouter",
    [
      {
        get label() {
          return t("ai.getApiKey");
        },
        url: "https://openrouter.ai/settings/keys",
      },
      {
        get label() {
          return t("ai.topUp");
        },
        url: "https://openrouter.ai/settings/credits",
      },
    ],
  ],
]);

/**
 * @name remoteAiAccountLinks
 * @description Where to create a key and add credit for a provider; empty for
 * an unknown provider.
 *
 * @example
 * remoteAiAccountLinks("groq");
 */
export function remoteAiAccountLinks(providerId: string): readonly ProviderAccountLink[] {
  return PROVIDER_ACCOUNT_LINKS.get(providerId) ?? [];
}

export function remoteAiKeyLabel(provider: RemoteAiProviderState): string {
  return provider.keyTier ? KEY_TIER_LABELS[provider.keyTier] : t("ai.noKey");
}

export function remoteAiConsentIsCurrent(provider: RemoteAiProviderState): boolean {
  return provider.acceptedDisclosureVersion === provider.currentDisclosureVersion;
}

export function remoteAiCanComplete(provider: RemoteAiProviderState): boolean {
  return Boolean(provider.keyTier) && remoteAiConsentIsCurrent(provider);
}

/**
 * The disclosure a user accepts before this provider may receive a request. It
 * names the destination the adapter actually reaches rather than restating a
 * host the renderer would have to keep in step by hand.
 */
export function remoteAiDisclosure(provider: RemoteAiProviderState): string {
  return t("ai.disclosure", { destination: provider.destination, provider: provider.label });
}

export function remoteAiConsentStatus(provider: RemoteAiProviderState): string {
  if (provider.acceptedDisclosureVersion == null) {
    return t("ai.disclosureNotAccepted");
  }
  return remoteAiConsentIsCurrent(provider)
    ? t("ai.disclosureAccepted")
    : t("ai.disclosureChanged");
}

export function vaultMessage(detection: CredentialVaultDetection | null): string | null {
  if (!detection) return null;
  return detection.detail ?? VAULT_MESSAGES[detection.state];
}

export function vaultAcceptsNewKeys(detection: CredentialVaultDetection | null): boolean {
  return detection?.state === "vault-ok" || detection?.state === "vault-no-collection";
}

export function remoteAiModelsFor(
  models: RemoteAiModelDirectory | null,
  providerId: string,
): RemoteAiModelListing[] {
  return (models?.models ?? []).filter((model) => model.providerId === providerId);
}

export function availableRemoteModel(
  selected: string | null,
  models: readonly RemoteAiModelListing[],
): string | null {
  return selected && models.some((model) => model.modelId === selected)
    ? selected
    : (models[0]?.modelId ?? null);
}

/** Integer micro-dollars per million tokens, rendered without floating-point money. */
export function formatPricePerMtok(micros: number): string {
  const whole = Math.trunc(micros / 1_000_000);
  const cents = Math.round((micros % 1_000_000) / 10_000)
    .toString()
    .padStart(2, "0");
  return `$${whole}.${cents}/MTok`;
}

export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    return t("ai.contextWindow", { size: `${Math.round(tokens / 1_000_000)}M` });
  }
  if (tokens >= 1_000) {
    return t("ai.contextWindow", { size: `${Math.round(tokens / 1_000)}K` });
  }
  return t("ai.contextWindow", { size: tokens });
}

export function remoteAiModelSummary(model: RemoteAiModelListing): string {
  const parts: string[] = [];
  if (model.contextWindowTokens != null) {
    parts.push(formatContextWindow(model.contextWindowTokens));
  }
  if (model.inputPriceMicrosPerMtok != null && model.outputPriceMicrosPerMtok != null) {
    parts.push(t("ai.priceIn", { price: formatPricePerMtok(model.inputPriceMicrosPerMtok) }));
    parts.push(t("ai.priceOut", { price: formatPricePerMtok(model.outputPriceMicrosPerMtok) }));
  } else {
    parts.push(t("ai.pricingUnknown"));
  }
  return parts.join(" · ");
}

export function catalogPricingNote(models: RemoteAiModelDirectory | null): string {
  if (!models) {
    return t("ai.catalogUnavailable");
  }
  const fetched = models.models.filter((model) => model.source === "fetched").length;
  const pricing = t("ai.pricesRecorded", { date: models.pricingAsOf });
  return fetched > 0 ? `${pricing} ${t("ai.unpricedModels", { count: fetched })}` : pricing;
}

/** Turns a rejected provider command into one actionable sentence. */
export function remoteAiErrorMessage(reason: unknown): string {
  const error = asProviderError(reason);
  if (!error) {
    return typeof reason === "object" && reason !== null && "message" in reason
      ? String(reason.message)
      : String(reason);
  }
  const hint = RECOVERY_HINTS[error.recoveryAction];
  return hint ? `${error.message} ${hint}` : error.message;
}

function asProviderError(reason: unknown): AiProviderError | null {
  if (typeof reason !== "object" || reason === null) return null;
  const candidate = reason as Partial<AiProviderError>;
  return typeof candidate.message === "string" &&
    typeof candidate.recoveryAction === "string" &&
    candidate.recoveryAction in RECOVERY_HINTS
    ? (candidate as AiProviderError)
    : null;
}
