import type { CalendarConnection, MirrorCalendar } from "@skriuw/renderer-core/contracts/workspace";
import type { GoogleCalendarWrite } from "@skriuw/renderer-core/calendar/google-writes";
import {
  GRAPH_API,
  OutlookStatus,
  outlookCall,
  outlookEventsUrl,
  outlookMissingMasters,
  outlookPages,
  outlookSignIn,
  outlookSyncToken,
  saveOutlookTokens,
} from "./outlook-calendar";
import { publishBrowserWorkspaceChange } from "./sync-events";
import { requestExpecting } from "./storage";

type TokenResponse = { access_token?: string; expires_in?: number; error?: string };

type TokenClient = {
  requestAccessToken: (options?: { prompt?: string; login_hint?: string }) => void;
};

type GoogleIdentity = {
  accounts: {
    oauth2: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }) => TokenClient;
      revoke: (token: string, done: () => void) => void;
    };
  };
};

type WritePlan = {
  calendar: MirrorCalendar;
  method: string;
  url: string;
  body: unknown;
  alsoPull: MirrorCalendar | null;
};

declare global {
  var google: GoogleIdentity | undefined;
}

const API = "https://www.googleapis.com/calendar/v3";
const SCOPE = "openid email https://www.googleapis.com/auth/calendar";
const GIS_URL = "https://accounts.google.com/gsi/client";
const TOKENS_KEY = "skriuw.google-calendar.tokens";
const POLL_MS = 5 * 60_000;
const MAX_PAGES = 40;

class GoogleStatus extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let identity: Promise<GoogleIdentity> | null = null;

function loadedIdentity(): GoogleIdentity | null {
  return globalThis.google?.accounts?.oauth2 ? globalThis.google : null;
}
let syncing: Promise<boolean> | null = null;
let interactive = 0;

function clientId(): string {
  const id = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
  if (!id) throw new Error("This build has no Google client. Set VITE_GOOGLE_CLIENT_ID.");
  return id;
}

function loadIdentity(): Promise<GoogleIdentity> {
  identity ??= new Promise((resolve, reject) => {
    const existing = loadedIdentity();
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_URL;
    script.async = true;
    script.onload = () => {
      const loaded = loadedIdentity();
      if (loaded) resolve(loaded);
      else reject(new Error("Google sign-in did not load."));
    };
    script.onerror = () => {
      identity = null;
      reject(new Error("Google sign-in could not load. Check the connection."));
    };
    document.head.append(script);
  });
  return identity;
}

function readTokens(): Record<string, { token: string; until: number }> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(TOKENS_KEY) ?? "{}");
    return value !== null && typeof value === "object"
      ? (value as Record<string, { token: string; until: number }>)
      : {};
  } catch {
    return {};
  }
}

function saveToken(connectionId: string, token: string | null, lifetime = 3_600): void {
  try {
    const tokens = readTokens();
    if (token === null) delete tokens[connectionId];
    else tokens[connectionId] = { token, until: Date.now() + (lifetime - 120) * 1_000 };
    sessionStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    return;
  }
}

async function requestToken(
  prompt: string,
  hint?: string,
): Promise<{ token: string; lifetime: number }> {
  const google = await loadIdentity();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPE,
      callback: (response) => {
        if (response.access_token) {
          resolve({ token: response.access_token, lifetime: response.expires_in ?? 3_600 });
        } else {
          reject(new Error(response.error ?? "Google did not grant access."));
        }
      },
      error_callback: (error) =>
        reject(
          new Error(
            error.type === "popup_closed"
              ? "The Google window was closed."
              : (error.message ?? "Google sign-in was blocked. Allow pop-ups and try again."),
          ),
        ),
    });
    client.requestAccessToken(hint ? { prompt, login_hint: hint } : { prompt });
  });
}

async function accessToken(connection: CalendarConnection, fresh: boolean): Promise<string> {
  const cached = readTokens()[connection.id];
  if (!fresh && cached && cached.until > Date.now()) return cached.token;
  if (interactive === 0) throw new Error("Sign in to Google again to keep this calendar in sync.");
  const granted = await requestToken("", connection.account);
  saveToken(connection.id, granted.token, granted.lifetime);
  return granted.token;
}

async function call(
  connection: CalendarConnection,
  method: string,
  url: string,
  body?: unknown,
): Promise<Record<string, unknown> | null> {
  for (const fresh of [false, true]) {
    const token = await accessToken(connection, fresh);
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined || body === null ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined || body === null ? undefined : JSON.stringify(body),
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
      throw new GoogleStatus(
        response.status,
        `Google answered ${response.status}. ${reason}`.trim(),
      );
    }
    return text.trim() === "" ? null : (JSON.parse(text) as Record<string, unknown>);
  }
  throw new Error("Google refused the sign-in twice.");
}

async function pages(
  connection: CalendarConnection,
  url: string,
): Promise<{ items: unknown[]; syncToken: string | null }> {
  const items: unknown[] = [];
  let syncToken: string | null = null;
  let page: string | null = null;
  for (let index = 0; index < MAX_PAGES; index += 1) {
    const address: string =
      page === null
        ? url
        : `${url}${url.includes("?") ? "&" : "?"}pageToken=${encodeURIComponent(page)}`;
    const value = await call(connection, "GET", address);
    if (Array.isArray(value?.["items"])) items.push(...(value["items"] as unknown[]));
    if (typeof value?.["nextSyncToken"] === "string") syncToken = value["nextSyncToken"];
    page = typeof value?.["nextPageToken"] === "string" ? value["nextPageToken"] : null;
    if (page === null) break;
  }
  return { items, syncToken };
}

function eventsUrl(calendar: MirrorCalendar, incremental: boolean): string {
  const base = `${API}/calendars/${encodeURIComponent(calendar.remoteId)}/events?maxResults=2500`;
  return incremental && calendar.syncToken
    ? `${base}&syncToken=${encodeURIComponent(calendar.syncToken)}`
    : base;
}

async function pullOutlook(
  connection: CalendarConnection,
  calendar: MirrorCalendar,
): Promise<boolean> {
  const now = Date.now();
  const { url, incremental } = outlookEventsUrl(calendar, now);
  let full = !incremental;
  let page: { items: unknown[]; deltaLink: string | null };
  try {
    page = await outlookPages(connection, url);
  } catch (error) {
    const expired =
      error instanceof OutlookStatus && (error.status === 410 || error.status === 400);
    if (!incremental || !expired) throw error;
    page = await outlookPages(
      connection,
      outlookEventsUrl({ ...calendar, syncToken: null }, now).url,
    );
    full = true;
  }
  for (const id of outlookMissingMasters(page.items)) {
    const master = await outlookCall(
      connection,
      "GET",
      `${GRAPH_API}/me/events/${encodeURIComponent(id)}`,
    );
    if (master !== null) page.items.push(master);
  }
  const syncToken =
    page.deltaLink === null ? null : outlookSyncToken(calendar, full, page.deltaLink, now);
  await requestExpecting(
    "google_calendar_events",
    { calendar, full, items: page.items, syncToken, now },
    "unit",
  );
  return full || page.items.length > 0;
}

async function pullCalendar(
  connection: CalendarConnection,
  calendar: MirrorCalendar,
): Promise<boolean> {
  if (connection.provider === "outlook") return pullOutlook(connection, calendar);
  const incremental = calendar.syncToken !== null;
  let full = !incremental;
  let page: { items: unknown[]; syncToken: string | null };
  try {
    page = await pages(connection, eventsUrl(calendar, incremental));
  } catch (error) {
    if (!(error instanceof GoogleStatus) || error.status !== 410) throw error;
    page = await pages(connection, eventsUrl(calendar, false));
    full = true;
  }
  if (!full && page.items.length === 0) return false;
  await requestExpecting(
    "google_calendar_events",
    { calendar, full, items: page.items, syncToken: page.syncToken, now: Date.now() },
    "unit",
  );
  return true;
}

async function saveConnection(connection: CalendarConnection): Promise<void> {
  await requestExpecting("save_calendar_connection", { connection }, "unit");
}

async function syncConnection(connection: CalendarConnection): Promise<boolean> {
  try {
    const list =
      connection.provider === "outlook"
        ? await outlookPages(connection, `${GRAPH_API}/me/calendars?$top=100`)
        : await pages(connection, `${API}/users/me/calendarList?maxResults=250`);
    const calendars = (await requestExpecting(
      "google_calendar_list",
      { connectionId: connection.id, items: list.items, now: Date.now() },
      "mirror_calendars",
    )) as MirrorCalendar[];
    let changed = false;
    for (const calendar of calendars) {
      changed = (await pullCalendar(connection, calendar)) || changed;
    }
    await saveConnection({ ...connection, lastSyncedAt: Date.now(), lastError: null });
    return changed;
  } catch (error) {
    await saveConnection({
      ...connection,
      lastError: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * @name browserGoogleConnections
 * @description The Google accounts connected in this browser.
 * @example await browserGoogleConnections()
 */
export async function browserGoogleConnections(): Promise<CalendarConnection[]> {
  return (await requestExpecting(
    "calendar_connections",
    undefined,
    "calendar_connections",
  )) as CalendarConnection[];
}

/**
 * @name browserGoogleSync
 * @description Pulls every connected account once. Calls that arrive while a
 * pull runs share it.
 * @example await browserGoogleSync()
 */
export async function browserGoogleSync(fromUser = true): Promise<boolean> {
  if (fromUser) interactive += 1;
  syncing ??= (async () => {
    let changed = false;
    let failure: unknown = null;
    const connections = (await browserGoogleConnections()).filter(
      (connection) => connection.provider !== "caldav",
    );
    for (const connection of connections) {
      try {
        changed = (await syncConnection(connection)) || changed;
      } catch (error) {
        failure = error;
      }
    }
    if (changed) publishBrowserWorkspaceChange({ calendarChanged: true });
    if (failure !== null && !changed) throw failure;
    return changed;
  })().finally(() => {
    syncing = null;
  });
  try {
    return await syncing;
  } finally {
    if (fromUser) interactive -= 1;
  }
}

async function connectOutlook(): Promise<CalendarConnection> {
  const { account, tokens } = await outlookSignIn();
  const existing = (await browserGoogleConnections()).find(
    (item) => item.account === account && item.provider === "outlook",
  );
  const connection: CalendarConnection = existing ?? {
    id: crypto.randomUUID().replaceAll("-", ""),
    provider: "outlook",
    account,
    createdAt: Date.now(),
    lastSyncedAt: null,
    lastError: null,
  };
  saveOutlookTokens(connection.id, tokens);
  await saveConnection(connection);
  await syncConnection(connection).catch(() => undefined);
  publishBrowserWorkspaceChange({ calendarChanged: true });
  return connection;
}

/**
 * @name browserGoogleConnect
 * @description Signs in to Google or Microsoft in a pop-up and pulls the
 * account's calendars into this browser.
 * @example await browserGoogleConnect("outlook")
 */
export async function browserGoogleConnect(
  provider: "google" | "outlook" = "google",
): Promise<CalendarConnection> {
  if (provider === "outlook") return connectOutlook();
  const granted = await requestToken("consent");
  const profile = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${granted.token}` },
  }).then((response) => response.json() as Promise<{ email?: string }>);
  const account = profile.email ?? "Google account";
  const existing = (await browserGoogleConnections()).find(
    (item) => item.account === account && item.provider === "google",
  );
  const connection: CalendarConnection = existing ?? {
    id: crypto.randomUUID().replaceAll("-", ""),
    provider: "google",
    account,
    createdAt: Date.now(),
    lastSyncedAt: null,
    lastError: null,
  };
  saveToken(connection.id, granted.token, granted.lifetime);
  await saveConnection(connection);
  await syncConnection(connection).catch(() => undefined);
  publishBrowserWorkspaceChange({ calendarChanged: true });
  return connection;
}

export async function browserGoogleDisconnect(id: string): Promise<void> {
  const token = readTokens()[id]?.token;
  saveToken(id, null);
  saveOutlookTokens(id, null);
  await requestExpecting("delete_calendar_connection", { id }, "unit");
  if (token) {
    loadIdentity()
      .then((google) => google.accounts.oauth2.revoke(token, () => undefined))
      .catch(() => undefined);
  }
  publishBrowserWorkspaceChange({ calendarChanged: true });
}

/**
 * @name browserGoogleWrite
 * @description Sends one change to Google, then pulls its calendar again.
 * @example await browserGoogleWrite({ kind: "delete", eventId })
 */
export async function browserGoogleWrite(change: GoogleCalendarWrite): Promise<void> {
  interactive += 1;
  try {
    await sendWrite(change);
  } finally {
    interactive -= 1;
  }
  publishBrowserWorkspaceChange({ calendarChanged: true });
}

async function sendWrite(change: GoogleCalendarWrite): Promise<void> {
  const plan = (await requestExpecting(
    "plan_google_write",
    { change },
    "google_write_plan",
  )) as WritePlan;
  const connection = (await browserGoogleConnections()).find(
    (item) => item.id === plan.calendar.connectionId,
  );
  if (!connection) throw new Error("That account is no longer connected.");
  try {
    if (connection.provider === "outlook") {
      await outlookCall(connection, plan.method, plan.url, plan.body);
    } else {
      await call(connection, plan.method, plan.url, plan.body);
    }
  } catch (error) {
    const gone =
      (error instanceof GoogleStatus || error instanceof OutlookStatus) &&
      (error.status === 404 || error.status === 410);
    if (!(gone && plan.method === "DELETE")) throw error;
  }
  try {
    await pullCalendar(connection, plan.calendar);
    if (plan.alsoPull) await pullCalendar(connection, plan.alsoPull);
  } catch (error) {
    console.warn("google calendar pull after a write failed", error);
  }
}

/**
 * @name browserGoogleEvent
 * @description One event as Google stores it, read live for its organizer,
 * guests and visibility.
 * @example await browserGoogleEvent(eventId)
 */
export async function browserGoogleEvent(eventId: string): Promise<Record<string, unknown> | null> {
  const plan = (await requestExpecting(
    "plan_google_read",
    { eventId },
    "google_write_plan",
  )) as WritePlan;
  const connection = (await browserGoogleConnections()).find(
    (item) => item.id === plan.calendar.connectionId,
  );
  if (!connection) throw new Error("That Google account is no longer connected.");
  return call(connection, plan.method, plan.url);
}

/**
 * @name startBrowserGoogleSync
 * @description Pulls connected Google accounts on start, whenever the tab
 * becomes visible again, and every five minutes while it stays visible. A pull
 * that needs a new sign-in records the error for the sidebar instead of
 * opening a window.
 * @example const stop = startBrowserGoogleSync();
 */
export function startBrowserGoogleSync(): () => void {
  function tick(): void {
    if (document.visibilityState !== "visible") return;
    browserGoogleSync(false).catch((error: unknown) =>
      console.warn("google calendar sync failed", error),
    );
  }
  tick();
  const timer = setInterval(tick, POLL_MS);
  document.addEventListener("visibilitychange", tick);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", tick);
  };
}
