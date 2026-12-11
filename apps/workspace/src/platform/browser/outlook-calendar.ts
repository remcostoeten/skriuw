import type { CalendarConnection, MirrorCalendar } from "@skriuw/renderer-core/contracts/workspace";

const AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPE = "openid email profile offline_access Calendars.ReadWrite";
export const GRAPH_API = "https://graph.microsoft.com/v1.0";
const PREFER = 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=200';
const TOKENS_KEY = "skriuw.outlook-calendar.tokens";
const DAY_MS = 86_400_000;
const PAST_DAYS = 60;
const FUTURE_DAYS = 400;
const REWINDOW_DAYS = 30;
const MAX_PAGES = 400;
const POPUP_WAIT_MS = 5 * 60_000;

type Tokens = { token: string; until: number; refresh: string | null };
type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  error_description?: string;
};

export class OutlookStatus extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function clientId(): string {
  const id = import.meta.env.VITE_MICROSOFT_CLIENT_ID as string | undefined;
  if (!id) throw new Error("This build has no Microsoft client. Set VITE_MICROSOFT_CLIENT_ID.");
  return id;
}

function redirectUri(): string {
  return new URL(`${import.meta.env.BASE_URL}oauth-callback.html`, window.location.origin).href;
}

function readTokens(): Record<string, Tokens> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(TOKENS_KEY) ?? "{}");
    return value !== null && typeof value === "object" ? (value as Record<string, Tokens>) : {};
  } catch {
    return {};
  }
}

/**
 * @name saveOutlookTokens
 * @description Keeps an account's tokens for this tab, or forgets them.
 * @example saveOutlookTokens(connection.id, null)
 */
export function saveOutlookTokens(connectionId: string, granted: TokenResponse | null): void {
  try {
    const tokens = readTokens();
    if (granted?.access_token) {
      tokens[connectionId] = {
        token: granted.access_token,
        until: Date.now() + ((granted.expires_in ?? 3_600) - 120) * 1_000,
        refresh: granted.refresh_token ?? tokens[connectionId]?.refresh ?? null,
      };
    } else {
      delete tokens[connectionId];
    }
    sessionStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    return;
  }
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function randomText(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function exchange(form: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(`${AUTHORITY}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(), scope: SCOPE, ...form }),
  });
  const value = (await response.json()) as TokenResponse;
  if (!response.ok || !value.access_token) {
    throw new Error(value.error_description?.split("\r\n")[0] ?? "Microsoft refused the sign-in.");
  }
  return value;
}

function waitForCode(popup: Window, state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (popup.closed) {
        clearInterval(timer);
        reject(new Error("The Microsoft window was closed."));
        return;
      }
      if (Date.now() - started > POPUP_WAIT_MS) {
        clearInterval(timer);
        popup.close();
        reject(new Error("Microsoft sign-in took longer than five minutes."));
        return;
      }
      let href = "";
      try {
        href = popup.location.href;
      } catch {
        return;
      }
      if (!href.startsWith(redirectUri())) return;
      clearInterval(timer);
      popup.close();
      const query = new URL(href).searchParams;
      const code = query.get("code");
      if (query.get("state") !== state) reject(new Error("The sign-in answer did not match."));
      else if (code) resolve(code);
      else reject(new Error(query.get("error_description") ?? "Microsoft did not grant access."));
    }, 200);
  });
}

function accountOf(idToken: string | undefined): string {
  try {
    const payload = idToken?.split(".")[1] ?? "";
    const claims = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))) as {
      email?: string;
      preferred_username?: string;
    };
    return claims.email ?? claims.preferred_username ?? "Microsoft account";
  } catch {
    return "Microsoft account";
  }
}

/**
 * @name outlookSignIn
 * @description Signs in to Microsoft in a pop-up with PKCE and returns the
 * tokens with the account's address.
 * @example const { account, tokens } = await outlookSignIn()
 */
export async function outlookSignIn(): Promise<{ account: string; tokens: TokenResponse }> {
  const verifier = randomText();
  const state = randomText();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const query = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    scope: SCOPE,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
    state,
    prompt: "select_account",
  });
  const popup = window.open(
    `${AUTHORITY}/authorize?${query}`,
    "skriuw-microsoft",
    "popup,width=520,height=680",
  );
  if (!popup) throw new Error("Microsoft sign-in was blocked. Allow pop-ups and try again.");
  const code = await waitForCode(popup, state);
  const tokens = await exchange({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  });
  return { account: accountOf(tokens.id_token), tokens };
}

async function accessToken(connection: CalendarConnection, fresh: boolean): Promise<string> {
  const stored = readTokens()[connection.id];
  if (!fresh && stored && stored.until > Date.now()) return stored.token;
  if (!stored?.refresh)
    throw new Error("Sign in to Microsoft again to keep this calendar in sync.");
  const granted = await exchange({ grant_type: "refresh_token", refresh_token: stored.refresh });
  saveOutlookTokens(connection.id, granted);
  return granted.access_token ?? "";
}

/**
 * @name outlookCall
 * @description One Graph request for an account, signing in again once when
 * the token expired.
 * @example await outlookCall(connection, "DELETE", url)
 */
export async function outlookCall(
  connection: CalendarConnection,
  method: string,
  url: string,
  body?: unknown,
): Promise<Record<string, unknown> | null> {
  for (const fresh of [false, true]) {
    const token = await accessToken(connection, fresh);
    const withBody = body !== undefined && body !== null;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Prefer: PREFER,
        ...(withBody ? { "Content-Type": "application/json" } : {}),
      },
      body: withBody ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 && !fresh) continue;
    const text = await response.text();
    if (!response.ok) {
      let reason = "";
      try {
        reason = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? "";
      } catch {
        reason = "";
      }
      throw new OutlookStatus(
        response.status,
        `Outlook answered ${response.status}. ${reason}`.trim(),
      );
    }
    return text.trim() === "" ? null : (JSON.parse(text) as Record<string, unknown>);
  }
  throw new Error("Outlook refused the sign-in twice.");
}

/**
 * @name outlookPages
 * @description Follows Graph's next links and returns the items with the
 * delta link the last page ended on.
 * @example await outlookPages(connection, `${GRAPH_API}/me/calendars`)
 */
export async function outlookPages(
  connection: CalendarConnection,
  url: string,
): Promise<{ items: unknown[]; deltaLink: string | null }> {
  const items: unknown[] = [];
  let deltaLink: string | null = null;
  let address: string | null = url;
  for (let index = 0; index < MAX_PAGES && address !== null; index += 1) {
    const value = await outlookCall(connection, "GET", address);
    if (Array.isArray(value?.["value"])) items.push(...(value["value"] as unknown[]));
    if (typeof value?.["@odata.deltaLink"] === "string") deltaLink = value["@odata.deltaLink"];
    const next = value?.["@odata.nextLink"];
    address = typeof next === "string" && next.startsWith(GRAPH_API) ? next : null;
  }
  return { items, deltaLink };
}

function windowStart(now: number): number {
  return now - (now % DAY_MS) - PAST_DAYS * DAY_MS;
}

function stamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

/**
 * @name outlookEventsUrl
 * @description The calendar view request of a pull: the stored delta link
 * while its window is recent, else a new window from 60 days back to 400
 * ahead. Mirrors `outlook_events_url` in skriuw-calendar-io.
 * @example const { url, incremental } = outlookEventsUrl(calendar, Date.now())
 */
export function outlookEventsUrl(
  calendar: MirrorCalendar,
  now: number,
): { url: string; incremental: boolean } {
  const [start, link] = calendar.syncToken?.split(/\|(.*)/s) ?? [];
  if (
    start !== undefined &&
    link?.startsWith(GRAPH_API) &&
    now - Number(start) < (PAST_DAYS + REWINDOW_DAYS) * DAY_MS
  ) {
    return { url: link, incremental: true };
  }
  const from = windowStart(now);
  const to = now - (now % DAY_MS) + FUTURE_DAYS * DAY_MS;
  return {
    url: `${GRAPH_API}/me/calendars/${encodeURIComponent(calendar.remoteId)}/calendarView/delta?startDateTime=${stamp(from)}&endDateTime=${stamp(to)}`,
    incremental: false,
  };
}

/**
 * @name outlookSyncToken
 * @description The sync token to keep after a pull: the start of its window
 * and the delta link it ended on.
 * @example outlookSyncToken(calendar, true, deltaLink, Date.now())
 */
export function outlookSyncToken(
  calendar: MirrorCalendar,
  full: boolean,
  deltaLink: string,
  now: number,
): string {
  const kept = Number(calendar.syncToken?.split("|")[0]);
  const start = full || !Number.isFinite(kept) ? windowStart(now) : kept;
  return `${start}|${deltaLink}`;
}

/**
 * @name outlookMissingMasters
 * @description The series masters that dates of a calendar view need for
 * their title and details but the page does not hold. Mirrors
 * `outlook_missing_masters` in skriuw-calendar-io.
 * @example for (const id of outlookMissingMasters(items)) fetchMaster(id)
 */
export function outlookMissingMasters(items: readonly unknown[]): string[] {
  const records = items.filter(
    (item): item is Record<string, unknown> => item !== null && typeof item === "object",
  );
  const held = new Set(
    records.filter((item) => item["type"] === "seriesMaster").map((item) => item["id"]),
  );
  const missing = records
    .filter((item) => !("subject" in item) && !("@removed" in item))
    .map((item) => item["seriesMasterId"])
    .filter((id): id is string => typeof id === "string" && !held.has(id));
  return [...new Set(missing)].sort();
}
