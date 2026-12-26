import { t } from "@/shared/i18n/translate";
import type { AiProviderError, AiRecoveryAction } from "@/contracts/ai";
import type { AiActionRun } from "@/features/ai/actions/model";

type AiRunStepId = "send" | "answer" | "write";

/**
 * `stopped` is not a failure: the writer ended the run, and the step it ended
 * has neither succeeded nor gone wrong. Painting it red would blame the
 * provider for something the writer chose.
 */
export type AiRunStepState = "pending" | "active" | "done" | "failed" | "stopped";

type AiRunStep = {
  id: AiRunStepId;
  label: string;
  state: AiRunStepState;
};

const STEP_ORDER: readonly AiRunStepId[] = ["send", "answer", "write"];

function stepLabels(providerLabel: string | null): Record<AiRunStepId, string> {
  return {
    send:
      providerLabel === null ? t("ai.stepSend") : t("ai.stepSendTo", { provider: providerLabel }),
    answer: t("ai.stepAnswer"),
    write: t("ai.stepWrite"),
  };
}

/**
 * How far a run reached, as the writer sees it. A run that is finished has no
 * active step; a run that failed marks the step it failed in, so "the provider
 * never answered" and "the provider stopped halfway through" are different
 * pictures rather than the same red banner.
 */
function reachedIndex(run: AiActionRun): number {
  if (run.stage === "generating") {
    return 2;
  }
  if (run.stage === "waiting") {
    return 1;
  }
  if (run.stage === "settled") {
    return run.preview.length > 0 ? 2 : 1;
  }
  return 0;
}

export function aiRunSteps(run: AiActionRun, providerLabel: string | null): readonly AiRunStep[] {
  const labels = stepLabels(providerLabel);
  if (run.phase === "composing") {
    return STEP_ORDER.map((id) => ({ id, label: labels[id], state: "pending" as const }));
  }
  const reached = reachedIndex(run);
  const live = run.phase === "streaming";
  const terminalState: AiRunStepState =
    run.phase === "done" ? "done" : run.phase === "cancelled" ? "stopped" : "failed";

  return STEP_ORDER.map((id, index) => {
    if (index < reached) {
      return { id, label: labels[id], state: "done" as const };
    }
    if (index > reached) {
      return { id, label: labels[id], state: "pending" as const };
    }
    return { id, label: labels[id], state: live ? "active" : terminalState };
  });
}

export function aiRunIsAbortable(run: AiActionRun): boolean {
  return run.phase === "streaming";
}

/** The one colour the card wears at a time, so its accent never contradicts its message. */
export type AiRunTone = "idle" | "live" | "result" | "failed" | "stopped";

export function aiRunTone(run: AiActionRun): AiRunTone {
  if (run.phase === "streaming") {
    return "live";
  }
  if (run.phase === "done") {
    return run.preview.trim().length > 0 ? "result" : "idle";
  }
  if (run.phase === "cancelled") {
    return "stopped";
  }
  if (run.phase === "error" || run.phase === "timeout") {
    return "failed";
  }
  return "idle";
}

const RECOVERY_HINTS: Record<AiRecoveryAction, string | null> = {
  get configure_credential() {
    return t("ai.hintCredential");
  },
  get retry() {
    return t("ai.hintRetry");
  },
  get choose_different_model() {
    return t("ai.hintDifferentModel");
  },
  get check_provider_status() {
    return t("ai.hintProviderStatus");
  },
  get reduce_request() {
    return t("ai.hintReduce");
  },
  get contact_provider() {
    return t("ai.hintContact");
  },
  none: null,
};

/** The one concrete next move a failure leaves the writer, or null when there is none. */
export function aiErrorHint(error: AiProviderError | null): string | null {
  return error === null ? null : RECOVERY_HINTS[error.recoveryAction];
}

export type AiStartFailure = {
  message: string;
  recoveryAction: AiRecoveryAction;
};

function reasonText(reason: unknown): string {
  if (typeof reason === "object" && reason !== null && "message" in reason) {
    return String((reason as { message: unknown }).message);
  }
  return String(reason);
}

function isAbortError(reason: unknown): boolean {
  return (
    typeof reason === "object" &&
    reason !== null &&
    "name" in reason &&
    (reason as { name: unknown }).name === "AbortError"
  );
}

/**
 * Translates a failure to open the stream into words for the writer. The seam
 * reports these in its own vocabulary — request ids, worker state, a runtime
 * check — none of which names anything the writer can do. Reasons the seam
 * has not taught us pass through unchanged rather than being guessed at.
 */
export function startErrorMessage(reason: unknown): AiStartFailure {
  if (isAbortError(reason)) {
    return {
      message: t("ai.stoppedBeforeSend"),
      recoveryAction: "retry",
    };
  }
  const text = reasonText(reason);
  if (text.includes("is already active")) {
    return {
      message: t("ai.stillClosing"),
      recoveryAction: "retry",
    };
  }
  if (text.includes("request is invalid")) {
    return {
      message: t("ai.providerRejected"),
      recoveryAction: "reduce_request",
    };
  }
  if (text.includes("worker is unavailable")) {
    return {
      message: t("ai.serviceNotRunning"),
      recoveryAction: "check_provider_status",
    };
  }
  const desktopRefusal = t("shared.needsDesktopApp", {
    capability: t("shared.capabilityAiCompletion"),
  });
  if (text.includes("needs the desktop app") || text === desktopRefusal) {
    return {
      message: t("ai.desktopOnly"),
      recoveryAction: "none",
    };
  }
  return { message: text, recoveryAction: "retry" };
}

/**
 * Elapsed run time, in whole tenths under ten seconds and whole seconds after.
 * A run that has not started has no duration to report.
 */
export function aiRunElapsedLabel(startedAt: number | null, now: number): string | null {
  if (startedAt === null) {
    return null;
  }
  const seconds = Math.max(0, (now - startedAt) / 1000);
  if (seconds < 1) {
    return null;
  }
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

/** How long a silent stream waits before the card says so out loud. */
export const AI_RUN_STALL_MS = 6000;

/**
 * A run that has been quiet long enough to be worth remarking on, with the
 * reason it is quiet. Null while the run is behaving.
 */
export function aiRunStallNote(run: AiActionRun, now: number): string | null {
  if (run.phase !== "streaming" || run.startedAt === null) {
    return null;
  }
  if (now - run.startedAt < AI_RUN_STALL_MS) {
    return null;
  }
  if (run.stage === "sending") {
    return t("ai.stallSending");
  }
  if (run.stage === "waiting") {
    return t("ai.stallWaiting");
  }
  return null;
}
