import {
  type SyncAccessConfiguration,
  type SyncAccessFailureCode,
  authenticateSyncRequest,
} from "./access";
import { readBoundedBytes } from "./bounded-body";
import { logFailure } from "./log";

export const MAX_SCHEDULED_REMINDERS = 200;
export const MAX_PUSH_PAYLOAD_BYTES = 4_096;
export const SCHEDULE_HORIZON_SECONDS = 15 * 24 * 60 * 60;
export const MAX_SUBSCRIPTIONS_PER_ACCOUNT = 20;
const MAX_ENDPOINT_LENGTH = 1_024;
const MAX_BODY_BYTES = 1_200 * 1_024;
const DELIVERY_BATCH = 200;
const MAX_TTL_SECONDS = 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;
const DEFAULT_SUBJECT = "https://skriuw.com";

const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

export type PushEnv = {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};

export type VapidKeys = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

type ScheduleDependencies = {
  accessConfiguration: SyncAccessConfiguration;
  database: D1Database;
  vapid: VapidKeys | null;
  nowEpochSeconds(): number;
};

type ScheduledReminder = { at: number; until: number; payload: string };

type ScheduleBody =
  | { ok: true; endpoint: string; reminders: ScheduledReminder[] }
  | { ok: false; status: number; code: string };

export type PushSend = (endpoint: string, init: RequestInit) => Promise<Response>;

type DeliveryDependencies = {
  database: D1Database;
  vapid: VapidKeys;
  nowEpochSeconds(): number;
  send: PushSend;
};

type ClaimedRow = {
  subscription_id: string;
  fire_at: number;
  expires_at: number;
  payload: string;
};

/**
 * @name vapidKeys
 * @description The VAPID key pair this deployment signs push requests with,
 * or null when either half is missing so the deployment advertises no push.
 *
 * @example
 * const vapid = vapidKeys(env);
 */
export function vapidKeys(env: PushEnv): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || DEFAULT_SUBJECT,
  };
}

/**
 * @name handlePushReminderRequest
 * @description Owner routes for the reminder schedule of one browser push
 * subscription. The browser encrypts every payload for its own subscription
 * before upload, so the Worker stores and forwards only ciphertext and the
 * moment to send it. A PUT replaces the whole schedule of that subscription.
 *
 * @example
 * await handlePushReminderRequest(request, dependencies);
 */
export async function handlePushReminderRequest(
  request: Request,
  dependencies: ScheduleDependencies,
): Promise<Response> {
  if (!dependencies.vapid) return errorResponse(503, "push_not_configured");
  if (request.method !== "PUT" && request.method !== "DELETE") {
    return errorResponse(405, "method_not_allowed");
  }
  const now = dependencies.nowEpochSeconds();
  const authentication = await authenticateSyncRequest(
    request,
    dependencies.accessConfiguration,
    now,
  );
  if (!authentication.ok) return accessError(authentication.code);
  const { subject: userId, sessionId, expiresAtEpochSeconds } = authentication.identity;

  const body = await readScheduleBody(request, now);
  if (!body.ok) return errorResponse(body.status, body.code);
  const subscriptionId = await endpointId(body.endpoint);
  const database = dependencies.database;

  if (request.method === "DELETE") {
    await database
      .prepare("DELETE FROM push_subscription WHERE id = ?1 AND user_id = ?2")
      .bind(subscriptionId, userId)
      .run();
    return Response.json({ scheduled: 0 }, { headers: { "Cache-Control": "no-store" } });
  }

  await database.batch([
    database
      .prepare(
        `INSERT INTO push_subscription
           (id, user_id, session_id, session_expires_at, endpoint, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
           user_id = excluded.user_id,
           session_id = excluded.session_id,
           session_expires_at = excluded.session_expires_at,
           endpoint = excluded.endpoint,
           updated_at = excluded.updated_at`,
      )
      .bind(subscriptionId, userId, sessionId, expiresAtEpochSeconds, body.endpoint, now),
    database.prepare("DELETE FROM push_reminder WHERE subscription_id = ?1").bind(subscriptionId),
    ...body.reminders.map((reminder) =>
      database
        .prepare(
          `INSERT INTO push_reminder (subscription_id, fire_at, expires_at, payload)
           VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(subscriptionId, reminder.at, reminder.until, reminder.payload),
    ),
    database
      .prepare(
        `DELETE FROM push_subscription WHERE user_id = ?1 AND id != ?3 AND id NOT IN (
           SELECT id FROM push_subscription WHERE user_id = ?1 AND id != ?3
           ORDER BY updated_at DESC, id LIMIT ?2
         )`,
      )
      .bind(userId, MAX_SUBSCRIPTIONS_PER_ACCOUNT - 1, subscriptionId),
  ]);
  return Response.json(
    { scheduled: body.reminders.length },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * @name deliverDueReminders
 * @description Sends every reminder whose moment has come. Due reminders are
 * claimed and removed in one statement, so overlapping runs never send one
 * twice. A reminder whose event already started, or whose session expired, is
 * dropped unsent; one the push service could not take right now is put back
 * for the next run. A subscription the push service reports gone is removed
 * with its schedule.
 *
 * @example
 * await deliverDueReminders({ database, vapid, nowEpochSeconds, send: fetch });
 */
export async function deliverDueReminders(dependencies: DeliveryDependencies): Promise<number> {
  const { database, vapid, send } = dependencies;
  const now = dependencies.nowEpochSeconds();
  const claimed = await database
    .prepare(
      `DELETE FROM push_reminder WHERE id IN (
         SELECT id FROM push_reminder WHERE fire_at <= ?1 ORDER BY fire_at LIMIT ?2
       ) RETURNING subscription_id, fire_at, expires_at, payload`,
    )
    .bind(now, DELIVERY_BATCH)
    .all<ClaimedRow>();
  const live = claimed.results.filter((row) => row.expires_at > now);
  if (live.length === 0) return 0;

  const subscriptionIds = [...new Set(live.map((row) => row.subscription_id))];
  const endpoints = new Map<string, string>();
  for (let offset = 0; offset < subscriptionIds.length; offset += 50) {
    const ids = subscriptionIds.slice(offset, offset + 50);
    const found = await database
      .prepare(
        `SELECT id, endpoint FROM push_subscription
         WHERE session_expires_at > ?1 AND id IN (${ids.map((_, index) => `?${index + 2}`).join(", ")})`,
      )
      .bind(now, ...ids)
      .all<{ id: string; endpoint: string }>();
    for (const row of found.results) endpoints.set(row.id, row.endpoint);
  }

  const tokens = new Map<string, Promise<string>>();
  function tokenFor(audience: string): Promise<string> {
    let token = tokens.get(audience);
    if (!token) {
      token = vapidToken(vapid, audience, now);
      tokens.set(audience, token);
    }
    return token;
  }

  const gone = new Set<string>();
  const retry: ClaimedRow[] = [];
  let sent = 0;
  await Promise.all(
    live.map(async (row) => {
      const endpoint = endpoints.get(row.subscription_id);
      if (!endpoint) return;
      try {
        const token = await tokenFor(new URL(endpoint).origin);
        const ttl = Math.min(MAX_TTL_SECONDS, row.expires_at - now);
        const response = await send(endpoint, {
          method: "POST",
          headers: {
            Authorization: `vapid t=${token}, k=${vapid.publicKey}`,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(ttl),
            Urgency: "high",
          },
          body: fromBase64Url(row.payload),
        });
        if (response.status === 404 || response.status === 410) {
          gone.add(row.subscription_id);
          return;
        }
        if (response.status === 429 || response.status >= 500) {
          retry.push(row);
          return;
        }
        if (!response.ok) {
          console.warn({
            event: "push_reminder_rejected",
            status: response.status,
            pushService: new URL(endpoint).host,
          });
          return;
        }
        sent += 1;
      } catch (error) {
        logFailure("push_reminder_failed", error);
        retry.push(row);
      }
    }),
  );
  const cleanup = [
    ...[...gone].map((id) =>
      database.prepare("DELETE FROM push_subscription WHERE id = ?1").bind(id),
    ),
    ...retry
      .filter((row) => !gone.has(row.subscription_id))
      .map((row) =>
        database
          .prepare(
            `INSERT INTO push_reminder (subscription_id, fire_at, expires_at, payload)
             SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM push_subscription WHERE id = ?1)`,
          )
          .bind(row.subscription_id, row.fire_at, row.expires_at, row.payload),
      ),
  ];
  if (cleanup.length > 0) await database.batch(cleanup);
  return sent;
}

async function readScheduleBody(request: Request, now: number): Promise<ScheduleBody> {
  const bytes = await readBoundedBytes(request, MAX_BODY_BYTES);
  if (!bytes.ok) {
    return bytes.code === "request_too_large"
      ? { ok: false, status: 413, code: "request_too_large" }
      : { ok: false, status: 400, code: "invalid_request" };
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes.bytes));
  } catch {
    return { ok: false, status: 400, code: "invalid_request" };
  }
  if (typeof value !== "object" || value === null) {
    return { ok: false, status: 400, code: "invalid_request" };
  }
  const record = value as Record<string, unknown>;
  const endpoint = record["endpoint"];
  if (typeof endpoint !== "string" || !isPushEndpoint(endpoint)) {
    return { ok: false, status: 400, code: "invalid_endpoint" };
  }
  if (request.method === "DELETE") return { ok: true, endpoint, reminders: [] };

  const list = record["reminders"];
  if (!Array.isArray(list)) return { ok: false, status: 400, code: "invalid_request" };
  if (list.length > MAX_SCHEDULED_REMINDERS) {
    return { ok: false, status: 413, code: "too_many_reminders" };
  }
  const reminders: ScheduledReminder[] = [];
  for (const item of list) {
    const reminder = readReminder(item, now);
    if (!reminder) return { ok: false, status: 400, code: "invalid_reminder" };
    if (reminder.at > now) reminders.push(reminder);
  }
  return { ok: true, endpoint, reminders };
}

function readReminder(item: unknown, now: number): ScheduledReminder | null {
  if (typeof item !== "object" || item === null) return null;
  const { at, until, payload } = item as Record<string, unknown>;
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(until)) return null;
  if (typeof payload !== "string" || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  const atSeconds = at as number;
  const untilSeconds = until as number;
  if (untilSeconds < atSeconds || atSeconds > now + SCHEDULE_HORIZON_SECONDS) return null;
  if (untilSeconds > atSeconds + SCHEDULE_HORIZON_SECONDS) return null;
  if (Math.floor((payload.length * 3) / 4) > MAX_PUSH_PAYLOAD_BYTES) return null;
  return { at: atSeconds, until: untilSeconds, payload };
}

function isPushEndpoint(value: string): boolean {
  if (value.length > MAX_ENDPOINT_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  return PUSH_SERVICE_HOSTS.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
}

async function endpointId(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return toBase64Url(new Uint8Array(digest));
}

async function vapidToken(vapid: VapidKeys, audience: string, now: number): Promise<string> {
  const publicKey = fromBase64Url(vapid.publicKey);
  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: vapid.privateKey,
      x: toBase64Url(publicKey.subarray(1, 33)),
      y: toBase64Url(publicKey.subarray(33, 65)),
      ext: false,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const encoder = new TextEncoder();
  const header = toBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = toBase64Url(
    encoder.encode(
      JSON.stringify({ aud: audience, exp: now + JWT_LIFETIME_SECONDS, sub: vapid.subject }),
    ),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(`${header}.${claims}`),
  );
  return `${header}.${claims}.${toBase64Url(new Uint8Array(signature))}`;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function accessError(code: SyncAccessFailureCode): Response {
  if (code.startsWith("credential_")) {
    return errorResponse(401, code, { "WWW-Authenticate": 'Bearer realm="skriuw-sync"' });
  }
  return errorResponse(503, code);
}

function errorResponse(status: number, code: string, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  return Response.json({ error: code }, { status, headers: responseHeaders });
}

export const pushReminderInternals = { isPushEndpoint, vapidToken, fromBase64Url, toBase64Url };
