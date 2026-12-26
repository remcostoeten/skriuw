import { authConfiguration } from "./config";
import { currentSessionToken } from "./session";

export type AccountSession = {
  token: string;
  device: string;
  lastUsedAt: number;
  current: boolean;
};

type WireSession = {
  id?: unknown;
  token?: unknown;
  userAgent?: unknown;
  updatedAt?: unknown;
};

// The server lists and ends sessions only for a recent sign-in.
export function sessionError(code: unknown): string {
  return code === "SESSION_NOT_FRESH"
    ? "For your security, sign out and sign back in to manage devices."
    : "The device list could not be reached. Try again.";
}

async function authRequest(path: string, body?: { token?: string }): Promise<unknown> {
  if (!authConfiguration.available) throw new Error(authConfiguration.reason);
  const token = await currentSessionToken();
  if (!token) throw new Error("Sign in again to manage devices.");
  const response = await fetch(`${authConfiguration.baseUrl}/api/auth/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const code = ((await response.json().catch(() => null)) as { code?: unknown } | null)?.code;
    throw new Error(sessionError(code));
  }
  return response.json();
}

/**
 * @name deviceLabel
 * @description A short name for a session, read from its user agent.
 *
 * @example
 * deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/130"); // "Chrome on Windows"
 */
export function deviceLabel(userAgent: string): string {
  const system = /android/i.test(userAgent)
    ? "Android"
    : /iphone|ipad|ios/i.test(userAgent)
      ? "iOS"
      : /windows/i.test(userAgent)
        ? "Windows"
        : /mac os|macintosh/i.test(userAgent)
          ? "macOS"
          : /linux/i.test(userAgent)
            ? "Linux"
            : null;
  const browser = /edg\//i.test(userAgent)
    ? "Edge"
    : /firefox\//i.test(userAgent)
      ? "Firefox"
      : /chrome\//i.test(userAgent)
        ? "Chrome"
        : /safari\//i.test(userAgent)
          ? "Safari"
          : null;
  if (browser && system) return `${browser} on ${system}`;
  return system ?? browser ?? "Unknown device";
}

/**
 * @name parseSessions
 * @description The account's sessions, this device first and then by last use.
 *
 * @example
 * parseSessions(await authRequest("list-sessions"), currentId);
 */
export function parseSessions(value: unknown, currentId: string | null): AccountSession[] {
  if (!Array.isArray(value)) throw new Error("The server sent an unexpected device list.");
  return (value as WireSession[])
    .filter((entry) => typeof entry.token === "string")
    .map((entry) => ({
      token: entry.token as string,
      device: deviceLabel(typeof entry.userAgent === "string" ? entry.userAgent : ""),
      lastUsedAt: Date.parse(String(entry.updatedAt)) || 0,
      current: entry.id === currentId,
    }))
    .sort(
      (left, right) =>
        Number(right.current) - Number(left.current) || right.lastUsedAt - left.lastUsedAt,
    );
}

export async function listSessions(): Promise<AccountSession[]> {
  const [sessions, own] = await Promise.all([
    authRequest("list-sessions"),
    authRequest("get-session"),
  ]);
  const currentId = (own as { session?: { id?: string } } | null)?.session?.id ?? null;
  return parseSessions(sessions, currentId);
}

export async function revokeSession(token: string): Promise<void> {
  await authRequest("revoke-session", { token });
}

export async function revokeOtherSessions(): Promise<void> {
  await authRequest("revoke-other-sessions", {});
}
