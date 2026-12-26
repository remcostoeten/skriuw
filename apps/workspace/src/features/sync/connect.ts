import { adoptWorkspaceSlot, connectWorkspaceSync } from "@/platform/runtime/commands";
import {
  adoptBoundStarterPreview,
  reclaimBoundStarterPreview,
} from "@/features/onboarding/reclaim";
import { authConfiguration } from "@/features/auth/config";
import { currentSessionToken } from "@/features/auth/session";
import { showToast } from "@/shared/ui/toast";
import { t } from "@/shared/i18n/translate";
import { clearConnectFailure, connectFailureText, reportConnectFailure } from "./connect-failure";

type CloudWorkspaceState = {
  content: "has-content" | "empty" | "unknown";
  /** Null only on a cloud that predates the route and cannot name a workspace. */
  workspaceId: string | null;
};

/**
 * Asks the cloud which workspace this account owns and whether it already
 * holds replicated history, without registering a device. A 404 means an older
 * cloud deployment that predates the route; every other failure propagates,
 * because a cloud that cannot answer this cannot run sync either.
 */
async function cloudWorkspaceState(token: string): Promise<CloudWorkspaceState> {
  if (!authConfiguration.available) {
    throw new Error(authConfiguration.reason);
  }
  const response = await fetch(`${authConfiguration.baseUrl}/v1/sync/state`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) {
    return { content: "unknown", workspaceId: null };
  }
  if (!response.ok) {
    throw new Error(t("sync.stateRequestFailed", { status: response.status }));
  }
  const body = (await response.json()) as {
    latestServerSequence?: unknown;
    workspaceId?: unknown;
  };
  if (typeof body.latestServerSequence !== "number") {
    throw new Error(t("sync.stateResponseInvalid"));
  }
  return {
    content: body.latestServerSequence > 0 ? "has-content" : "empty",
    workspaceId: typeof body.workspaceId === "string" ? body.workspaceId : null,
  };
}

/**
 * Links this device to its cloud workspace using the stored session credential.
 * An account has no capability other than sync, so authenticating is the point
 * at which the user asked for it; pausing afterwards stays a separate choice.
 *
 * Sign-in must never silently remove content, so the starter preview is only
 * reclaimed when the account already holds a real workspace the preview would
 * pollute. An empty account adopts the preview instead: the notes sync up as
 * its first content. When the cloud predates the state route the legacy
 * reclaim runs, and when the cloud is unreachable neither decision is made —
 * the thrown error also keeps sync from connecting and pushing prematurely.
 *
 * Routing to the account's own local workspace happens first, so an account
 * that does not own the running one never reaches the preview decision or the
 * sync guard; the runtime reopens on its storage and signs in again there.
 */
export async function connectSyncForCurrentSession(): Promise<void> {
  const token = await currentSessionToken();
  if (!token) return;
  if (!authConfiguration.available) {
    throw new Error(authConfiguration.reason);
  }
  const state = await cloudWorkspaceState(token);
  if (state.workspaceId !== null) {
    const adoption = await adoptWorkspaceSlot(state.workspaceId);
    if (adoption === "switched") return;
  }
  if (state.content === "empty") {
    await adoptBoundStarterPreview();
  } else {
    await reclaimBoundStarterPreview();
  }
  await connectWorkspaceSync(token, authConfiguration.baseUrl);
}

/**
 * @name startSyncAfterSignIn
 * @description Turns sync on after a successful sign-in. Sync is the only
 * thing an account unlocks, so signing in must not leave the workspace in a
 * signed-in, local-only state that does nothing. A failure is reported: the
 * Account settings row reads "Sync could not start" with a Resume sync action.
 *
 * @example
 * bindAccountLifecycle({ flushPendingWork, signedIn: startSyncAfterSignIn, signedOut });
 */
export function startSyncAfterSignIn(): void {
  clearConnectFailure();
  void connectSyncForCurrentSession().then(clearConnectFailure, (error: unknown) => {
    reportConnectFailure(error);
    showToast({
      message: t("sync.couldNotStart", { reason: connectFailureText(error) }),
      durationMs: 10_000,
    });
  });
}
