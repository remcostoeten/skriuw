import type { SentinelClientOptions, sentinelClient } from "@better-auth/infra/client";
import type { BetterFetchPlugin, ResponseContext } from "better-auth/client";

type CreateSentinel = (options?: SentinelClientOptions) => ReturnType<typeof sentinelClient>;
type GuardedRequest = Pick<ResponseContext["request"], "url" | "method">;

function isUnguarded({ url, method }: GuardedRequest): boolean {
  return method.toUpperCase() === "GET" || new URL(url).pathname.endsWith("/sign-out");
}

/**
 * @name onDemandSentinel
 * @description Sentinel client plugin that is created by the first request the
 * server guards. Creating it fingerprints the machine, which blocks the main
 * thread and posts the result to a third party, while the server ignores the
 * fingerprint on session reads and sign-out.
 *
 * @example
 * createAuthClient({ plugins: [onDemandSentinel(sentinelClient)] });
 */
export function onDemandSentinel(create: CreateSentinel) {
  let sentinel: ReturnType<CreateSentinel> | null = null;
  const plugin: BetterFetchPlugin = {
    id: "on-demand-sentinel",
    name: "on-demand-sentinel",
    hooks: {
      onRequest: async (context) => {
        if (isUnguarded(context)) return context;
        sentinel ??= create({ autoSolveChallenge: true });
        let current = context;
        for (const { hooks } of sentinel.fetchPlugins) {
          current = await hooks.onRequest(current);
        }
        return current;
      },
      onResponse: async (context) => {
        if (!sentinel || isUnguarded(context.request)) return context;
        let current = context;
        for (const { hooks } of sentinel.fetchPlugins) {
          current = (await hooks.onResponse?.(current)) ?? current;
        }
        return current;
      },
    },
  };
  return { id: "sentinel" as const, fetchPlugins: [plugin] };
}
