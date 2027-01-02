import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { currentSessionToken } from "../session";

/**
 * @name sessionFetch
 * @description Fetch for the auth client that answers a desktop session read
 * without a stored credential locally, so a signed-out launch sends nothing.
 * The browser always asks, because its session may live in a cookie.
 *
 * @example
 * createAuthClient({ fetchOptions: { customFetchImpl: sessionFetch } });
 */
export async function sessionFetch(input: string | URL | Request, init?: RequestInit) {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  if (
    pathname.endsWith("/get-session") &&
    !isBrowserRuntime() &&
    (await currentSessionToken()) === undefined
  ) {
    return Response.json(null);
  }
  return fetch(input, init);
}
