import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  CredentialVerification,
  CredentialVerifier,
  SyncAccessConfiguration,
} from "../../../apps/sync/src/access";
import {
  MAX_SCHEDULED_REMINDERS,
  MAX_SUBSCRIPTIONS_PER_ACCOUNT,
  type PushSend,
  type VapidKeys,
  deliverDueReminders,
  handlePushReminderRequest,
  pushReminderInternals,
} from "../../../apps/sync/src/push-reminders";

const NOW = 1_800_000_000;
const OWNER_TOKEN = "owner-token";
const OTHER_TOKEN = "other-token";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-a";
const OTHER_ENDPOINT = "https://web.push.apple.com/device-b";
const PAYLOAD = "AAECAwQFBgcICQ";

const { toBase64Url, fromBase64Url } = pushReminderInternals;

class TokenVerifier implements CredentialVerifier {
  async verifyBearerToken(token: string): Promise<CredentialVerification> {
    const subject =
      token === OWNER_TOKEN ? "user-owner" : token === OTHER_TOKEN ? "user-other" : null;
    if (subject === null) return { ok: false, code: "credential_invalid" };
    return {
      ok: true,
      identity: { subject, sessionId: `session-${subject}`, expiresAtEpochSeconds: NOW + 3_600 },
    };
  }
}

const accessConfiguration: SyncAccessConfiguration = {
  state: "ready",
  credentialVerifier: new TokenVerifier(),
  membershipSource: {
    async lookupMembership() {
      return { state: "denied" };
    },
  },
};

type ScheduleRequest = {
  endpoint: string;
  reminders?: { at: number; until: number; payload: string }[];
};

let vapid: VapidKeys;
let vapidPublic: CryptoKey;

function route(
  method: string,
  body: ScheduleRequest,
  options: { token?: string; keys?: VapidKeys | null } = {},
): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const token = options.token === undefined ? OWNER_TOKEN : options.token;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return handlePushReminderRequest(
    new Request("https://cloud.test/v1/push/reminders", {
      method,
      headers,
      body: JSON.stringify(body),
    }),
    {
      accessConfiguration,
      database: env.AUTH_DB,
      vapid: options.keys === undefined ? vapid : options.keys,
      nowEpochSeconds: () => NOW,
    },
  );
}

function reminder(at: number, until = at + 600, payload = PAYLOAD) {
  return { at, until, payload };
}

type Sent = { endpoint: string; init: RequestInit };

function recorder(status = 201): { sent: Sent[]; send: PushSend } {
  const sent: Sent[] = [];
  return {
    sent,
    send: async (endpoint, init) => {
      sent.push({ endpoint, init });
      return new Response(null, { status });
    },
  };
}

function deliver(at: number, send: PushSend): Promise<number> {
  return deliverDueReminders({
    database: env.AUTH_DB,
    vapid,
    nowEpochSeconds: () => at,
    send,
  });
}

async function scheduledCount(): Promise<number> {
  const row = await env.AUTH_DB.prepare("SELECT COUNT(*) AS count FROM push_reminder").first<{
    count: number;
  }>();
  return row?.count ?? 0;
}

async function subscriptionCount(): Promise<number> {
  const row = await env.AUTH_DB.prepare("SELECT COUNT(*) AS count FROM push_subscription").first<{
    count: number;
  }>();
  return row?.count ?? 0;
}

beforeAll(async () => {
  await applyD1Migrations(env.AUTH_DB, env.TEST_MIGRATIONS);
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  vapid = { publicKey: toBase64Url(raw), privateKey: jwk.d ?? "", subject: "https://skriuw.test" };
  vapidPublic = pair.publicKey;
}, 15_000);

beforeEach(async () => {
  await env.AUTH_DB.batch([
    env.AUTH_DB.prepare("DELETE FROM push_reminder"),
    env.AUTH_DB.prepare("DELETE FROM push_subscription"),
    env.AUTH_DB.prepare(`DELETE FROM "session"`),
    env.AUTH_DB.prepare(`DELETE FROM "user"`),
    ...["user-owner", "user-other"].flatMap((id) => [
      env.AUTH_DB.prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
         VALUES (?1, ?1, ?1 || '@test', 1, 0, 0)`,
      ).bind(id),
      env.AUTH_DB.prepare(
        `INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId)
         VALUES ('session-' || ?1, 0, 'token-' || ?1, 0, 0, ?1)`,
      ).bind(id),
    ]),
  ]);
});

describe("push reminder schedule", () => {
  it("stores the encrypted reminders of one subscription", async () => {
    const response = await route("PUT", {
      endpoint: ENDPOINT,
      reminders: [reminder(NOW + 60), reminder(NOW + 120)],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ scheduled: 2 });
    expect(await scheduledCount()).toBe(2);
  });

  it("replaces the schedule on every upload and skips moments already passed", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60), reminder(NOW + 90)] });
    const response = await route("PUT", {
      endpoint: ENDPOINT,
      reminders: [reminder(NOW - 30), reminder(NOW + 300)],
    });
    expect(await response.json()).toEqual({ scheduled: 1 });
    expect(await scheduledCount()).toBe(1);
  });

  it("refuses requests without a session, without push keys, or for other hosts", async () => {
    expect((await route("PUT", { endpoint: ENDPOINT, reminders: [] }, { token: "" })).status).toBe(
      401,
    );
    expect((await route("PUT", { endpoint: ENDPOINT, reminders: [] }, { keys: null })).status).toBe(
      503,
    );
    const elsewhere = await route("PUT", { endpoint: "https://example.com/hook", reminders: [] });
    expect(elsewhere.status).toBe(400);
    expect(await elsewhere.json()).toEqual({ error: "invalid_endpoint" });
    const insecure = await route("PUT", {
      endpoint: "http://fcm.googleapis.com/fcm/send/x",
      reminders: [],
    });
    expect(insecure.status).toBe(400);
  });

  it("rejects malformed and oversized schedules", async () => {
    const tooMany = Array.from({ length: MAX_SCHEDULED_REMINDERS + 1 }, (_, index) =>
      reminder(NOW + 60 + index),
    );
    expect((await route("PUT", { endpoint: ENDPOINT, reminders: tooMany })).status).toBe(413);
    const farAway = await route("PUT", {
      endpoint: ENDPOINT,
      reminders: [reminder(NOW + 40 * 24 * 60 * 60)],
    });
    expect(farAway.status).toBe(400);
    const plaintext = await route("PUT", {
      endpoint: ENDPOINT,
      reminders: [reminder(NOW + 60, NOW + 600, "not base64url!")],
    });
    expect(plaintext.status).toBe(400);
    expect(await scheduledCount()).toBe(0);
  });

  it("forgets a subscription and its schedule on delete", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60)] });
    const response = await route("DELETE", { endpoint: ENDPOINT });
    expect(response.status).toBe(200);
    expect(await subscriptionCount()).toBe(0);
    expect(await scheduledCount()).toBe(0);
  });

  it("lets another account delete nothing but its own subscriptions", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60)] });
    await route("DELETE", { endpoint: ENDPOINT }, { token: OTHER_TOKEN });
    expect(await scheduledCount()).toBe(1);
  });

  it("keeps the newest subscription when an account reaches its limit", async () => {
    for (let index = 0; index < MAX_SUBSCRIPTIONS_PER_ACCOUNT; index += 1) {
      await route("PUT", { endpoint: `${ENDPOINT}-${index}`, reminders: [] });
    }
    await route("PUT", { endpoint: `${ENDPOINT}-z`, reminders: [reminder(NOW + 60)] });
    expect(await subscriptionCount()).toBe(MAX_SUBSCRIPTIONS_PER_ACCOUNT);
    expect(await scheduledCount()).toBe(1);
  });

  it("stops when the session that scheduled it signs out", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60)] });
    await env.AUTH_DB.prepare(`DELETE FROM "session" WHERE id = 'session-user-owner'`).run();
    expect(await subscriptionCount()).toBe(0);
    expect(await scheduledCount()).toBe(0);
  });
});

describe("push reminder delivery", () => {
  it("sends due reminders once with a valid VAPID signature", async () => {
    await route("PUT", {
      endpoint: ENDPOINT,
      reminders: [reminder(NOW + 60, NOW + 900), reminder(NOW + 600)],
    });
    const { sent, send } = recorder();
    expect(await deliver(NOW + 61, send)).toBe(1);
    expect(await deliver(NOW + 61, send)).toBe(0);
    expect(sent).toHaveLength(1);

    const [request] = sent;
    expect(request?.endpoint).toBe(ENDPOINT);
    const headers = new Headers(request?.init.headers);
    expect(headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(headers.get("TTL")).toBe(String(NOW + 900 - (NOW + 61)));
    expect(headers.get("Urgency")).toBe("high");
    expect(new Uint8Array(request?.init.body as Uint8Array)).toEqual(fromBase64Url(PAYLOAD));

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(headers.get("Authorization") ?? "");
    expect(match?.[2]).toBe(vapid.publicKey);
    const [header = "", claims = "", signature = ""] = (match?.[1] ?? "").split(".");
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(claims)))).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: NOW + 61 + 12 * 60 * 60,
      sub: "https://skriuw.test",
    });
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      vapidPublic,
      fromBase64Url(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(valid).toBe(true);
  });

  it("drops a reminder whose event already started", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60, NOW + 120)] });
    const { sent, send } = recorder();
    expect(await deliver(NOW + 200, send)).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await scheduledCount()).toBe(0);
  });

  it("puts a reminder back when the push service is briefly unavailable", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60, NOW + 900)] });
    const busy = recorder(503);
    expect(await deliver(NOW + 61, busy.send)).toBe(0);
    expect(await scheduledCount()).toBe(1);
    const ready = recorder();
    expect(await deliver(NOW + 121, ready.send)).toBe(1);
    expect(await scheduledCount()).toBe(0);
  });

  it("never sends one reminder twice from overlapping runs", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60)] });
    const { sent, send } = recorder();
    await Promise.all([deliver(NOW + 61, send), deliver(NOW + 61, send)]);
    expect(sent).toHaveLength(1);
  });

  it("drops reminders once the session that scheduled them expired", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 3_650, NOW + 4_000)] });
    const { sent, send } = recorder();
    expect(await deliver(NOW + 3_700, send)).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("never lets the push service hold a reminder past the event start", async () => {
    await route("PUT", { endpoint: ENDPOINT, reminders: [reminder(NOW + 60, NOW + 80)] });
    const { sent, send } = recorder();
    await deliver(NOW + 61, send);
    expect(new Headers(sent[0]?.init.headers).get("TTL")).toBe("19");
  });

  it("removes a subscription the push service reports gone", async () => {
    await route("PUT", {
      endpoint: OTHER_ENDPOINT,
      reminders: [reminder(NOW + 60), reminder(NOW + 600)],
    });
    const { send } = recorder(410);
    await deliver(NOW + 61, send);
    expect(await subscriptionCount()).toBe(0);
    expect(await scheduledCount()).toBe(0);
  });
});
