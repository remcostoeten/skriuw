export { WorkspaceSyncObject } from "./workspace-sync-object";

import { productionSyncAccessConfiguration } from "./access";
import {
  AI_CATALOG_ROUTE,
  catalogRefreshDue,
  refreshAiCatalog,
  serveAiCatalog,
} from "./ai-catalog";
import { WorkspaceContentStore } from "./content-store";
import {
  AUTH_FRESH_SESSION_AGE_SECONDS,
  configuredOAuthProviders,
  createAuth,
  corsHeaders,
  handleAuthRequest,
  withHeaders,
} from "./auth";
import { SYNC_ROUTE_NAMES, handlePublicSyncRequest, logSyncSecurityEvent } from "./public-api";
import {
  SUPPORTED_ARCHIVE_VERSIONS,
  SUPPORTED_SYNC_PROTOCOL_VERSIONS,
  WORKER_CONTRACT,
  WORKSPACE_DURABLE_OBJECT_SCHEMA_VERSION,
  WORKSPACE_OPERATION_SYNC_POLICY_V1,
} from "./contracts";
import { handleSyncProvisionRequest, handleSyncWorkspaceStateRequest } from "./provision";
import { handleDesktopSignInRequest } from "./desktop-sign-in";
import { handleProviderLinkRequest } from "./provider-link";
import { handleAccountDeletionRequest } from "./account-deletion";
import { logFailure, logRequest } from "./log";
import { handleShareTakedownRequest } from "./note-share-takedown";
import { handleNoteShareRequest, handlePublicShareRequest, newShareId } from "./note-shares";
import {
  type PushEnv,
  deliverDueReminders,
  handlePushReminderRequest,
  vapidKeys,
} from "./push-reminders";

function jsonError(status: number, code: string): Response {
  return Response.json({ error: code }, { status });
}

/**
 * Unauthenticated capability report. `status` and `publicSync` keep the shape
 * older clients already read; the rest lets a client, an operator, or the
 * release gate learn what this deployment serves before depending on it.
 * Every value is derived from the constants the Worker itself runs on, so the
 * report cannot claim a capability the code does not have.
 */
function healthReport(env: Env) {
  return {
    status: "ok",
    publicSync: true,
    syncProtocolVersions: SUPPORTED_SYNC_PROTOCOL_VERSIONS,
    durableObjectSchemaVersion: WORKSPACE_DURABLE_OBJECT_SCHEMA_VERSION,
    routes: SYNC_ROUTE_NAMES,
    noteShares: true,
    authProviders: configuredOAuthProviders(env),
    workerContract: WORKER_CONTRACT,
    archiveVersions: SUPPORTED_ARCHIVE_VERSIONS,
    operationTypes: WORKSPACE_OPERATION_SYNC_POLICY_V1.map(
      ({ operationType }) => operationType,
    ).sort(),
    clientCapabilityReport: true,
    pushPublicKey: vapidKeys(env as Env & PushEnv)?.publicKey ?? null,
  };
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return Response.json(healthReport(env), {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }
  if (request.method === "GET" && url.pathname === AI_CATALOG_ROUTE) {
    return serveAiCatalog(request, env.SYNC_CONTENT);
  }
  if (url.pathname.startsWith("/shares/")) {
    return handlePublicShareRequest(request, env.AUTH_DB, env.SYNC_CONTENT);
  }
  if (url.pathname.startsWith("/v1/operator/")) {
    return handleShareTakedownRequest(request, {
      database: env.AUTH_DB,
      images: env.SYNC_CONTENT,
      operatorToken: (env as Env & { OPERATOR_TOKEN?: string }).OPERATOR_TOKEN,
      nowEpochSeconds: () => Math.floor(Date.now() / 1_000),
    });
  }
  if (url.pathname.startsWith("/api/auth/")) {
    return handleAuthRequest(request, env);
  }
  if (url.pathname.startsWith("/v1/auth/desktop/")) {
    return handleDesktopSignInRequest(request, env);
  }
  if (url.pathname.startsWith("/v1/")) {
    const headers = corsHeaders(request, env);
    if (!headers) return jsonError(403, "origin_not_allowed");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (url.pathname === "/v1/auth/link") {
      return withHeaders(await handleProviderLinkRequest(request, env), headers);
    }
    const accessConfiguration = productionSyncAccessConfiguration(env);
    function nowEpochSeconds() {
      return Math.floor(Date.now() / 1_000);
    }
    function resolveWorkspace(workspaceId: string) {
      return env.WORKSPACES.getByName(workspaceId);
    }
    const response =
      url.pathname === "/v1/shares" || url.pathname.startsWith("/v1/shares/")
        ? await handleNoteShareRequest(request, {
            accessConfiguration,
            database: env.AUTH_DB,
            images: env.SYNC_CONTENT,
            publicOrigin: env.PUBLIC_SHARE_ORIGIN,
            nowEpochSeconds,
            newShareId,
          })
        : url.pathname === "/v1/sync/provision"
          ? await handleSyncProvisionRequest(request, {
              accessConfiguration,
              database: env.AUTH_DB,
              nowEpochSeconds,
            })
          : url.pathname === "/v1/sync/state"
            ? await handleSyncWorkspaceStateRequest(request, {
                accessConfiguration,
                resolveWorkspace,
                nowEpochSeconds,
              })
            : url.pathname === "/v1/account" && request.method === "DELETE"
              ? await handleAccountDeletionRequest(request, {
                  accessConfiguration,
                  database: env.AUTH_DB,
                  shareImages: env.SYNC_CONTENT,
                  resolveWorkspace,
                  nowEpochSeconds,
                  hasFreshSession: async (headers) => {
                    const auth = await createAuth(env);
                    const session = await auth.api.getSession({ headers });
                    return (
                      session !== null &&
                      Date.now() - session.session.createdAt.getTime() <=
                        AUTH_FRESH_SESSION_AGE_SECONDS * 1_000
                    );
                  },
                  deleteAuthUser: async (headers) => {
                    const auth = await createAuth(env);
                    await auth.api.deleteUser({ headers, body: {} });
                  },
                })
              : url.pathname === "/v1/push/reminders"
                ? await handlePushReminderRequest(request, {
                    accessConfiguration,
                    database: env.AUTH_DB,
                    vapid: vapidKeys(env as Env & PushEnv),
                    nowEpochSeconds,
                  })
                : await handlePublicSyncRequest(request, {
                    accessConfiguration,
                    resolveWorkspace,
                    contentStore: new WorkspaceContentStore(env.SYNC_CONTENT),
                    log: logSyncSecurityEvent,
                    nowEpochSeconds,
                    rateLimiter: env.SYNC_RATE_LIMIT,
                  });
    if (response.status === 101) {
      return response;
    }
    return withHeaders(response, headers);
  }
  return jsonError(404, "not_found");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const started = Date.now();
    try {
      const response = await route(request, env);
      logRequest(request, response.status, Date.now() - started);
      return response;
    } catch (error) {
      logFailure("request_failed", error);
      logRequest(request, 500, Date.now() - started);
      throw error;
    }
  },
  async scheduled(controller: ScheduledController, env: Env, context: ExecutionContext) {
    if (catalogRefreshDue(controller.scheduledTime)) {
      context.waitUntil(
        refreshAiCatalog(env.SYNC_CONTENT, (url) => fetch(url), new Date(controller.scheduledTime)),
      );
    }
    const vapid = vapidKeys(env as Env & PushEnv);
    if (!vapid) return;
    context.waitUntil(
      deliverDueReminders({
        database: env.AUTH_DB,
        vapid,
        nowEpochSeconds: () => Math.floor(Date.now() / 1_000),
        send: (endpoint, init) => fetch(endpoint, init),
      }).catch((cause: unknown) => {
        logFailure("reminder_delivery_failed", cause);
        throw cause;
      }),
    );
  },
} satisfies ExportedHandler<Env>;
