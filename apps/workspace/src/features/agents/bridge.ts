import { t } from "@/shared/i18n/translate";
import { getVersion } from "@tauri-apps/api/app";
import { listen, type Event } from "@tauri-apps/api/event";
import { commitOperations, commitReferenceOperations } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";
import { searchWorkspace } from "@/platform/runtime/commands";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { noop } from "@skriuw/shared/helpers/noop";
import { showToast } from "@/shared/ui/toast";
import {
  AGENT_REQUEST_EVENT,
  answerAgentRequest,
  attachAgentBridge,
  detachAgentBridge,
} from "./commands";
import type { ToolContext } from "./context";
import { isJsonObject, parseJson, type JsonObject } from "./protocol/json";
import { createAgentServer, type AgentServer } from "./protocol/server";
import { parseClipRequest } from "./clip-request";
import { AGENT_INSTRUCTIONS, AGENT_TOOLS } from "./tools";

type RequestPayload = { requestId: number; message: string };

/**
 * @name createAgentWorkspaceServer
 * @description The MCP server over this window's store, writing through the
 * same commit path as the interface so agent changes show up live.
 *
 * @example
 * const server = createAgentWorkspaceServer(store, "0.56.0");
 */
export function createAgentWorkspaceServer(store: RendererStore, version: string): AgentServer {
  const context: ToolContext = {
    store,
    commit: (operations) => commitOperations(store, operations),
    commitReferences: (operations) => commitReferenceOperations(store, operations),
    flush: flushPendingWork,
    search: (query, limit) => searchWorkspace(query, limit),
    now: () => Date.now(),
    createId: () => crypto.randomUUID(),
  };
  return createAgentServer(AGENT_TOOLS, () => context, {
    version,
    instructions: AGENT_INSTRUCTIONS,
  });
}

/**
 * @name bindAgentBridge
 * @description Answers requests from the local agent endpoint once the
 * workspace is open. The backend refuses agent requests until this window
 * attaches, and again after it detaches.
 *
 * @example
 * const unbind = await bindAgentBridge(store);
 */
export async function bindAgentBridge(store: RendererStore): Promise<() => void> {
  if (isBrowserRuntime()) return noop;
  const version = await getVersion().catch(() => "dev");
  const server = createAgentWorkspaceServer(store, version);
  const unlisten = await listen(AGENT_REQUEST_EVENT, (event: Event<RequestPayload>) => {
    const payload = readPayload(event.payload);
    if (payload === null) return;
    const clip = readClip(payload.message);
    if (clip !== null) {
      void answerClip(store, payload.requestId, clip).catch((error) =>
        console.error("web clip could not be answered", error),
      );
      return;
    }
    void server
      .handle(payload.message)
      .then((answer) =>
        answerAgentRequest(
          payload.requestId,
          answer ?? JSON.stringify({ jsonrpc: "2.0", id: null, result: {} }),
        ),
      )
      .catch((error: unknown) => console.error("agent request could not be answered", error));
  });
  await attachAgentBridge().catch((error: unknown) => {
    unlisten();
    throw error;
  });
  return () => {
    unlisten();
    detachAgentBridge().catch((error: unknown) =>
      console.error("agent bridge detach failed", error),
    );
  };
}

function readPayload(payload: RequestPayload): RequestPayload | null {
  if (typeof payload?.requestId !== "number" || typeof payload.message !== "string") {
    console.error("agent request payload was malformed");
    return null;
  }
  return payload;
}

/** The web clipper's envelope carries no `method`, so no MCP request can pose as one. */
function readClip(message: string): JsonObject | null {
  const parsed = parseJson(message);
  if (parsed === null || !isJsonObject(parsed) || parsed.method !== undefined) return null;
  return isJsonObject(parsed.clip) ? parsed.clip : null;
}

async function answerClip(store: RendererStore, requestId: number, request: JsonObject) {
  let answer: string;
  try {
    const { createWebClip } = await import("@/features/transfer/web-clip");
    const result = await createWebClip(store, parseClipRequest(request));
    showToast({ message: t("agents.clipped", { title: result.title }) });
    answer = JSON.stringify(result);
  } catch (error) {
    answer = JSON.stringify({ error: error instanceof Error ? error.message : String(error) });
  }
  await answerAgentRequest(requestId, answer);
}
