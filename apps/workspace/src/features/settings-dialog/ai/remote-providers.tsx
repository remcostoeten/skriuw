import { settingsCopy } from "@/shared/ui/settings-copy";
import type { FormEvent } from "react";
import type {
  CredentialVaultDetection,
  RemoteAiKeyTier,
  RemoteAiModelDirectory,
  RemoteAiProviderState,
} from "@/contracts/ai";
import {
  catalogPricingNote,
  remoteAiAccountLinks,
  remoteAiCanComplete,
  remoteAiConsentIsCurrent,
  remoteAiConsentStatus,
  remoteAiDisclosure,
  remoteAiKeyLabel,
  remoteAiModelSummary,
  remoteAiModelsFor,
  useRemoteSourceStatus,
  vaultAcceptsNewKeys,
  vaultMessage,
} from "@/features/ai/remote-providers";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { cn } from "@skriuw/shared/helpers/cn";
import { Radio } from "@/shared/ui/radio";
import { Select } from "@/shared/ui/select";
import {
  settingsButton,
  settingsButtonDanger,
  settingsGroupHint,
  settingsRowDescription,
  settingsTextInput,
} from "@/shared/ui/settings-controls";
import { emptyDraft, type RemoteProviderDraft } from "./remote-provider-draft";

type PanelProps = {
  providers: RemoteAiProviderState[];
  models: RemoteAiModelDirectory | null;
  vault: CredentialVaultDetection | null;
  drafts: Record<string, RemoteProviderDraft>;
  onDraftChange: (providerId: string, change: Partial<RemoteProviderDraft>) => void;
  onAcceptDisclosure: (providerId: string) => void;
  onSaveKey: (providerId: string) => void;
  onVerifyKey: (providerId: string) => void;
  onRemoveKey: (providerId: string) => void;
  onRevoke: (providerId: string) => void;
  onRefreshModels: (providerId: string) => void;
  spendLimitFor: (providerId: string) => number | null;
  onSpendLimitChange: (providerId: string, dollars: number | null) => void;
};

type CardProps = Pick<
  PanelProps,
  | "models"
  | "onDraftChange"
  | "onAcceptDisclosure"
  | "onSaveKey"
  | "onVerifyKey"
  | "onRemoveKey"
  | "onRevoke"
  | "onRefreshModels"
  | "spendLimitFor"
  | "onSpendLimitChange"
> & {
  provider: RemoteAiProviderState;
  draft: RemoteProviderDraft;
  vaultAvailable: boolean;
};

export function RemoteProvidersPanel({
  providers,
  models,
  vault,
  drafts,
  onDraftChange,
  onAcceptDisclosure,
  onSaveKey,
  onVerifyKey,
  onRemoveKey,
  onRevoke,
  onRefreshModels,
  spendLimitFor,
  onSpendLimitChange,
}: PanelProps) {
  const vaultNote = vaultMessage(vault);
  const vaultAvailable = vaultAcceptsNewKeys(vault);
  return (
    <div className="py-2">
      <p className={settingsGroupHint}>{settingsCopy.ai.bringYourOwnKeyKeysGo}</p>
      {vaultNote ? (
        <p className="mb-3 rounded-lg border border-border bg-theme-deep px-3 py-2 text-[11px] text-theme-secondary">
          {vaultNote}
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        {providers.map((provider) => (
          <RemoteProviderCard
            key={provider.providerId}
            provider={provider}
            draft={drafts[provider.providerId] ?? emptyDraft()}
            models={models}
            vaultAvailable={vaultAvailable}
            onDraftChange={onDraftChange}
            onAcceptDisclosure={onAcceptDisclosure}
            onSaveKey={onSaveKey}
            onVerifyKey={onVerifyKey}
            onRemoveKey={onRemoveKey}
            onRevoke={onRevoke}
            onRefreshModels={onRefreshModels}
            spendLimitFor={spendLimitFor}
            onSpendLimitChange={onSpendLimitChange}
          />
        ))}
      </div>
      <p className="mt-3 text-[11px] text-theme-secondary">{catalogPricingNote(models)}</p>
      <RemoteSourceNote />
    </div>
  );
}

function RemoteSourceNote() {
  const status = useRemoteSourceStatus();
  if (status === null) return null;
  return (
    <div role="status" className="mt-1 text-[11px] text-theme-secondary">
      {status.catalogCheckedAtMs !== null && (
        <p className="m-0">
          Catalog last updated {new Date(status.catalogCheckedAtMs).toLocaleString()}.
        </p>
      )}
      {status.errors.map((error) => (
        <p key={error} className="m-0 text-destructive">
          Couldn't refresh: {error}
        </p>
      ))}
    </div>
  );
}

function RemoteProviderCard({
  provider,
  draft,
  models,
  vaultAvailable,
  onDraftChange,
  onAcceptDisclosure,
  onSaveKey,
  onVerifyKey,
  onRemoveKey,
  onRevoke,
  onRefreshModels,
  spendLimitFor,
  onSpendLimitChange,
}: CardProps) {
  const providerModels = remoteAiModelsFor(models, provider.providerId);
  const consented = remoteAiConsentIsCurrent(provider);
  const ready = remoteAiCanComplete(provider);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSaveKey(provider.providerId);
  }

  return (
    <section
      aria-label={provider.label}
      className="overflow-hidden rounded-xl border border-border bg-theme-deep"
    >
      <header className="flex items-center gap-3 px-3.5 py-3">
        <span
          className={cn(
            "h-2.5 w-2.5 shrink-0 rounded-full border",
            ready ? "border-emerald-500/40 bg-emerald-500" : "border-border bg-theme-dim",
          )}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium">{provider.label}</span>
          <span className={settingsRowDescription}>
            {remoteAiKeyLabel(provider)} · {remoteAiConsentStatus(provider)}
          </span>
          <span className="mt-0.5 flex flex-wrap gap-x-2">
            {remoteAiAccountLinks(provider.providerId).map((link) => (
              <button
                key={link.url}
                type="button"
                className="cursor-pointer text-[11px] text-theme-secondary underline underline-offset-2 outline-none hover:text-foreground focus-visible:text-foreground"
                onClick={() => void openExternalUrl(link.url)}
              >
                {link.label}
              </button>
            ))}
          </span>
        </span>
        {consented ? (
          <button
            type="button"
            className={cn(settingsButton, settingsButtonDanger)}
            disabled={draft.busy}
            onClick={() => onRevoke(provider.providerId)}
          >
            Revoke
          </button>
        ) : null}
      </header>

      {consented ? null : (
        <div className="border-t border-border px-3.5 py-3">
          <p className="text-[11px] leading-[1.5] text-theme-secondary">
            {remoteAiDisclosure(provider)}
          </p>
          <button
            type="button"
            className={cn(settingsButton, "mt-2.5")}
            disabled={draft.busy}
            onClick={() => onAcceptDisclosure(provider.providerId)}
          >
            {provider.acceptedDisclosureVersion == null
              ? settingsCopy.ai.acceptAndContinue
              : settingsCopy.ai.reviewAndAccept}
          </button>
        </div>
      )}

      {consented ? (
        <div className="border-t border-border px-3.5 py-3">
          <form className="flex gap-2 max-[620px]:flex-col" onSubmit={handleSubmit}>
            <input
              className={cn(settingsTextInput, "min-w-0 flex-1 max-[620px]:w-full")}
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={`${provider.label} API key`}
              placeholder={
                provider.keyTier ? settingsCopy.ai.replaceStoredKey : settingsCopy.ai.pasteApiKey
              }
              value={draft.key}
              disabled={draft.busy}
              onChange={(event) =>
                onDraftChange(provider.providerId, { key: event.currentTarget.value })
              }
            />
            <button
              type="submit"
              className={settingsButton}
              disabled={draft.busy || draft.key.trim().length === 0}
            >
              Save key
            </button>
          </form>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <KeyTierChoice
              providerId={provider.providerId}
              tier={draft.tier}
              vaultAvailable={vaultAvailable}
              disabled={draft.busy}
              onDraftChange={onDraftChange}
            />
          </div>

          {providerModels.length > 0 ? (
            <div className="mt-3 flex items-center gap-2 text-[11px] text-theme-secondary max-[620px]:flex-col max-[620px]:items-start">
              <span>Test with</span>
              <Select
                label="Test with"
                className="min-w-0 max-[620px]:w-full"
                triggerClassName="w-full"
                value={draft.modelId ?? providerModels[0]?.modelId ?? ""}
                options={providerModels.map((model) => ({
                  value: model.modelId,
                  label: model.label,
                  detail: remoteAiModelSummary(model),
                }))}
                disabled={draft.busy}
                onChange={(modelId) => onDraftChange(provider.providerId, { modelId })}
                align="start"
              />
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-theme-secondary">
              {settingsCopy.ai.noModelsAreListedForThis}
            </p>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={settingsButton}
              disabled={
                draft.busy ||
                providerModels.length === 0 ||
                (!provider.keyTier && draft.key.trim().length === 0)
              }
              onClick={() => onVerifyKey(provider.providerId)}
            >
              Test key
            </button>
            {ready && provider.supportsModelListing ? (
              <button
                type="button"
                className={settingsButton}
                disabled={draft.busy}
                onClick={() => onRefreshModels(provider.providerId)}
              >
                Refresh models
              </button>
            ) : null}
            {provider.keyTier ? (
              <button
                type="button"
                className={cn(settingsButton, draft.removeArmed && settingsButtonDanger)}
                disabled={draft.busy}
                onBlur={() => onDraftChange(provider.providerId, { removeArmed: false })}
                onClick={() => onRemoveKey(provider.providerId)}
              >
                {draft.removeArmed ? "Confirm remove" : "Remove key"}
              </button>
            ) : null}
          </div>

          <label className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-theme-secondary">
            Warn me after $
            <input
              key={spendLimitFor(provider.providerId) ?? "none"}
              className={cn(settingsTextInput, "w-20 tabular-nums")}
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              placeholder="No limit"
              aria-label={`${provider.label} spending warning in dollars over 30 days`}
              defaultValue={spendLimitFor(provider.providerId) ?? ""}
              onBlur={(event) => {
                const value = Number(event.currentTarget.value);
                onSpendLimitChange(provider.providerId, value > 0 ? value : null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
            spent in 30 days
          </label>

          {draft.status ? (
            <p className="mt-2.5 text-[11px] text-theme-secondary" aria-live="polite">
              {draft.status}
            </p>
          ) : null}
          {draft.error ? (
            <p role="alert" className="mt-2.5 text-[11px] text-destructive">
              {draft.error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function KeyTierChoice({
  providerId,
  tier,
  vaultAvailable,
  disabled,
  onDraftChange,
}: {
  providerId: string;
  tier: RemoteAiKeyTier;
  vaultAvailable: boolean;
  disabled: boolean;
  onDraftChange: (providerId: string, change: Partial<RemoteProviderDraft>) => void;
}) {
  return (
    <>
      <label className="flex items-center gap-1.5 text-[11px] text-theme-secondary">
        <Radio
          name={`${providerId}-key-tier`}
          checked={tier === "vault"}
          disabled={disabled || !vaultAvailable}
          onChange={() => onDraftChange(providerId, { tier: "vault" })}
        />
        System keyring
      </label>
      <label className="flex items-center gap-1.5 text-[11px] text-theme-secondary">
        <Radio
          name={`${providerId}-key-tier`}
          checked={tier === "session-only"}
          disabled={disabled}
          onChange={() => onDraftChange(providerId, { tier: "session-only" })}
        />
        {settingsCopy.ai.thisSessionOnly}
      </label>
    </>
  );
}
