import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import {
  configureSemanticSearch,
  rebuildSemanticIndex,
  semanticSearchStatus,
  type SemanticSearchStatus,
} from "@/platform/runtime/commands";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsTextInput,
  settingsToggleInput,
} from "@/shared/ui/settings-controls";

const REFRESH_MS = 2_000;

function progress(status: SemanticSearchStatus): string {
  const counted = t("settingsAppearance.indexedNotes", {
    indexed: status.indexed,
    total: status.total,
  });
  return status.indexing ? t("settingsAppearance.indexingProgress", { counted }) : counted;
}

export function SemanticSearchSettings() {
  const t = useT();
  const [status, setStatus] = useState<SemanticSearchStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enabled = status?.enabled ?? false;

  useEffect(() => {
    let current = true;
    function refresh(): void {
      semanticSearchStatus()
        .then((loaded) => {
          if (current) setStatus(loaded);
        })
        .catch((cause) => console.warn("semantic search status failed", cause));
    }
    refresh();
    const timer = enabled ? window.setInterval(refresh, REFRESH_MS) : undefined;
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [enabled]);

  function apply(change: Promise<SemanticSearchStatus>): void {
    setError(null);
    change.then(setStatus).catch((cause) => setError(String(cause)));
  }

  const problem = error ?? status?.problem ?? null;

  return (
    <SettingsGroup
      id="semantic-search"
      title={t("settingsAppearance.semanticSearch")}
      keywords={t("settingsAppearance.semanticKeywords")}
    >
      <SettingsRow
        as="label"
        label={t("settingsAppearance.searchByMeaning")}
        detail={t("settingsAppearance.searchByMeaningDetail")}
      >
        <input
          type="checkbox"
          data-directional-focus
          className={settingsToggleInput}
          checked={enabled}
          disabled={status === null}
          onChange={(event) => {
            if (status) apply(configureSemanticSearch(event.currentTarget.checked, status.model));
          }}
        />
      </SettingsRow>
      {status !== null ? (
        <SettingsRow
          label={t("settingsAppearance.embeddingModel")}
          detail={t("settingsAppearance.embeddingModelDetail")}
        >
          <input
            key={status.model}
            type="text"
            aria-label={t("settingsAppearance.embeddingModel")}
            spellCheck={false}
            autoComplete="off"
            className={settingsTextInput}
            defaultValue={status.model}
            onBlur={(event) => {
              const model = event.currentTarget.value.trim();
              if (model && model !== status.model) {
                apply(configureSemanticSearch(status.enabled, model));
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </SettingsRow>
      ) : null}
      {status?.enabled ? (
        <SettingsRow label={t("settingsAppearance.index")} detail={progress(status)}>
          <button
            type="button"
            className={settingsButton}
            onClick={() => apply(rebuildSemanticIndex())}
          >
            {t("settingsAppearance.rebuild")}
          </button>
        </SettingsRow>
      ) : null}
      {problem !== null ? (
        <p role="status" className="m-0 py-2 text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </SettingsGroup>
  );
}
