import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import {
  agentServerStatus,
  claudeCodeCommand,
  configureAgentServer,
  configureWebClipper,
  mcpClientConfig,
  rotateAgentServerToken,
  rotateWebClipToken,
  type AgentServerStatus,
} from "@/features/agents/commands";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import {
  SettingToggle,
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsRowDescription,
  settingsSection,
  settingsTextInput,
} from "@/shared/ui/settings-controls";
import { showToast } from "@/shared/ui/toast";

const codeBlock =
  "m-0 max-h-48 w-full overflow-auto whitespace-pre-wrap break-all rounded-md border border-theme-divider bg-theme-deep px-3 py-2 font-mono text-xs select-text";

function copy(text: string, what: string): void {
  void navigator.clipboard
    ?.writeText(text)
    .then(() => showToast({ message: t("settingsAgents.copiedWhat", { what }) }))
    .catch((error: unknown) =>
      showToast({
        message: t("settingsAgents.copyFailed", {
          what,
          error: error instanceof Error ? error.message : String(error),
        }),
      }),
    );
}

function statusText(status: AgentServerStatus): string {
  if (status.error !== null) return status.error;
  if (!status.enabled) return t("settingsAgents.off");
  return status.running
    ? t("settingsAgents.listening", { url: status.url })
    : t("settingsAgents.starting");
}

function masked(token: string): string {
  return `${token.slice(0, 6)}${"•".repeat(20)}`;
}

export function AgentsSection() {
  const t = useT();
  const [status, setStatus] = useState<AgentServerStatus | null>(null);
  const [port, setPort] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [clipRevealed, setClipRevealed] = useState(false);

  useEffect(() => {
    let live = true;
    agentServerStatus()
      .then((current) => {
        if (!live) return;
        setStatus(current);
        setPort(String(current.port));
      })
      .catch((error: unknown) =>
        showToast({ message: t("settingsAgents.accessUnreadable", { error: String(error) }) }),
      );
    return () => {
      live = false;
    };
  }, []);

  function apply(work: () => Promise<AgentServerStatus>): void {
    setBusy(true);
    work()
      .then((current) => {
        setStatus(current);
        setPort(String(current.port));
      })
      .catch((error: unknown) => showToast({ message: String(error) }))
      .finally(() => setBusy(false));
  }

  function savePort(): void {
    if (status === null) return;
    const value = Number(port);
    if (!Number.isInteger(value) || value < 1024 || value > 65_535) {
      showToast({ message: t("settingsAgents.choosePort") });
      setPort(String(status.port));
      return;
    }
    if (value !== status.port) apply(() => configureAgentServer(status.enabled, value));
  }

  if (status === null) {
    return <p className="text-sm text-theme-secondary">{t("settingsAgents.loading")}</p>;
  }

  const token = revealed ? status.token : masked(status.token);
  const clipToken = clipRevealed ? status.clipToken : masked(status.clipToken);

  return (
    <section aria-label={t("settingsAgents.preferences")} className={settingsSection}>
      <SettingsGroup
        id="agent-access"
        title={t("settingsAgents.agentAccess")}
        keywords={t("settingsAgents.accessKeywords")}
      >
        <SettingToggle
          label={t("settingsAgents.letAgents")}
          detail={t("settingsAgents.letAgentsDetail")}
          checked={status.enabled}
          disabled={busy}
          onChange={(enabled) => apply(() => configureAgentServer(enabled, status.port))}
        />
        <SettingsRow label={t("settingsAgents.status")} detail={statusText(status)} />
        <SettingsRow label={t("settingsAgents.port")} detail={t("settingsAgents.portDetail")}>
          <input
            aria-label={t("settingsAgents.portLabel")}
            className={`${settingsTextInput} w-24`}
            inputMode="numeric"
            value={port}
            disabled={busy}
            onChange={(event) => setPort(event.currentTarget.value.replace(/\D/g, "").slice(0, 5))}
            onBlur={savePort}
            onKeyDown={(event) => {
              if (event.key === "Enter") savePort();
            }}
          />
        </SettingsRow>
      </SettingsGroup>
      {status.enabled && (
        <SettingsGroup
          id="agent-connect"
          title={t("settingsAgents.connectAgent")}
          keywords={t("settingsAgents.connectKeywords")}
        >
          <SettingsRow
            label={t("settingsAgents.claudeCode")}
            detail={t("settingsAgents.runOnce")}
            stack
            notes={<pre className={codeBlock}>{claudeCodeCommand(status)}</pre>}
          >
            <button
              type="button"
              className={settingsButton}
              onClick={() => copy(claudeCodeCommand(status), t("settingsAgents.claudeCommand"))}
            >
              {t("settingsAgents.copyCommand")}
            </button>
          </SettingsRow>
          <SettingsRow
            label={t("settingsAgents.otherClients")}
            detail={t("settingsAgents.otherClientsDetail")}
            stack
            notes={<pre className={codeBlock}>{mcpClientConfig(status)}</pre>}
          >
            <button
              type="button"
              className={settingsButton}
              onClick={() => copy(mcpClientConfig(status), t("settingsAgents.mcpConfiguration"))}
            >
              {t("settingsAgents.copyConfiguration")}
            </button>
          </SettingsRow>
          <SettingsRow
            label={t("settingsAgents.accessToken")}
            detail={t("settingsAgents.accessTokenDetail")}
            notes={<span className={`${settingsRowDescription} font-mono break-all`}>{token}</span>}
          >
            <span className="flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                className={settingsButton}
                onClick={() => setRevealed(!revealed)}
              >
                {revealed ? t("settingsAgents.hide") : t("settingsAgents.show")}
              </button>
              <button
                type="button"
                className={settingsButton}
                onClick={() => copy(status.token, t("settingsAgents.theToken"))}
              >
                {t("settingsAgents.copy")}
              </button>
              <InlineConfirm
                confirmLabel={t("settingsAgents.replaceToken")}
                message={t("settingsAgents.agentsStop")}
                onConfirm={() => apply(rotateAgentServerToken)}
                renderIdle={(arm) => (
                  <button type="button" className={settingsButton} disabled={busy} onClick={arm}>
                    {t("settingsAgents.newToken")}
                  </button>
                )}
              />
            </span>
          </SettingsRow>
        </SettingsGroup>
      )}
      <SettingsGroup
        id="web-clipper"
        title={t("settingsAgents.webClipper")}
        keywords={t("settingsAgents.clipperKeywords")}
      >
        <SettingToggle
          label={t("settingsAgents.letClipper")}
          detail={t("settingsAgents.letClipperDetail")}
          checked={status.clipperEnabled}
          disabled={busy}
          onChange={(enabled) => apply(() => configureWebClipper(enabled))}
        />
        {status.clipperEnabled && (
          <SettingsRow
            label={t("settingsAgents.clipperToken")}
            detail={t("settingsAgents.clipperTokenDetail")}
            notes={
              <span className={`${settingsRowDescription} font-mono break-all`}>{clipToken}</span>
            }
          >
            <span className="flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                className={settingsButton}
                onClick={() => setClipRevealed(!clipRevealed)}
              >
                {clipRevealed ? t("settingsAgents.hide") : t("settingsAgents.show")}
              </button>
              <button
                type="button"
                className={settingsButton}
                onClick={() => copy(status.clipToken, t("settingsAgents.theClipperToken"))}
              >
                {t("settingsAgents.copy")}
              </button>
              <InlineConfirm
                confirmLabel={t("settingsAgents.replaceToken")}
                message={t("settingsAgents.extensionStops")}
                onConfirm={() => apply(rotateWebClipToken)}
                renderIdle={(arm) => (
                  <button type="button" className={settingsButton} disabled={busy} onClick={arm}>
                    {t("settingsAgents.newToken")}
                  </button>
                )}
              />
            </span>
          </SettingsRow>
        )}
      </SettingsGroup>
    </section>
  );
}
