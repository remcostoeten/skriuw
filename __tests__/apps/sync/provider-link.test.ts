import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createAuth, handleAuthRequest, type AuthEnv } from "../../../apps/sync/src/auth";
import { handleDesktopSignInRequest } from "../../../apps/sync/src/desktop-sign-in";
import { handleProviderLinkRequest } from "../../../apps/sync/src/provider-link";

const ORIGIN = "https://skriuw.com";
const PASSWORD = "correct-horse-battery";
const STATE = "a".repeat(40);
const configured: AuthEnv = {
  ...env,
  BETTER_AUTH_SECRET: "x".repeat(40),
  GITHUB_CLIENT_ID: "github-id",
  GITHUB_CLIENT_SECRET: "github-secret",
};
const base = env.BETTER_AUTH_URL;

function stubGitHub(email: string, accountId: number, verified = true) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/login/oauth/access_token")) {
      return Response.json({ access_token: "provider-token", token_type: "bearer" });
    }
    if (url.endsWith("/user/emails")) return Response.json([{ email, primary: true, verified }]);
    if (url.endsWith("/user")) return Response.json({ id: accountId, login: "sam", email });
    throw new Error(`unexpected request to ${url}`);
  });
}

async function register(email: string): Promise<string> {
  const response = await handleAuthRequest(
    new Request(`${base}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email, password: PASSWORD, name: "Sam" }),
    }),
    configured,
  );
  expect(response.status).toBe(200);
  return response.headers.get("set-auth-token") ?? "";
}

async function finishCallback(start: Response): Promise<Response> {
  const state = new URL(start.headers.get("Location") ?? "").searchParams.get("state") ?? "";
  const cookie = start.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return handleAuthRequest(
    new Request(`${base}/api/auth/callback/github?code=c1&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: cookie },
    }),
    configured,
  );
}

async function desktopCallback(): Promise<URL> {
  const start = await handleDesktopSignInRequest(
    new Request(`${base}/v1/auth/desktop/start?provider=github&state=${STATE}`),
    configured,
  );
  const response = await finishCallback(start);
  return new URL(response.headers.get("Location") ?? "", base);
}

async function desktopLinkToken(): Promise<string> {
  return (await desktopCallback()).searchParams.get("link_token") ?? "";
}

function link(bearer: string, linkToken: string): Promise<Response> {
  return handleProviderLinkRequest(
    new Request(`${base}/v1/auth/link`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ linkToken }),
    }),
    configured,
  );
}

describe("connecting a provider to a password account", () => {
  beforeAll(async () => {
    await applyD1Migrations(env.AUTH_DB, env.TEST_MIGRATIONS);
    await createAuth(configured);
  }, 30_000);
  afterEach(() => vi.unstubAllGlobals());

  it("links after a password sign-in and lets the provider sign in alone", async () => {
    const bearer = await register("desktop@example.com");
    stubGitHub("desktop@example.com", 101);
    const refused = await desktopCallback();
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    const linkToken = refused.searchParams.get("link_token") ?? "";

    const handoff = await handleDesktopSignInRequest(new Request(refused), configured);
    expect(await handoff.text()).toContain(`link_token=${linkToken}`);

    const linked = await link(bearer, linkToken);
    expect(linked.status).toBe(200);
    expect(await linked.json()).toEqual({ provider: "github" });

    const accepted = await desktopCallback();
    expect(accepted.searchParams.get("error")).toBeNull();
    expect((await link(bearer, linkToken)).status).toBe(400);
  });

  it("hands the link token to the popup", async () => {
    const bearer = await register("popup@example.com");
    stubGitHub("popup@example.com", 102);
    const start = await handleAuthRequest(
      new Request(
        `${base}/api/auth/oauth-popup/start?provider=github&popupOrigin=${encodeURIComponent(ORIGIN)}&popupNonce=n1`,
      ),
      configured,
    );
    const page = await (await finishCallback(start)).text();
    const payload = JSON.parse(/application\/json"[^>]*>(.*?)<\/script>/s.exec(page)?.[1] ?? "");
    expect(payload).toMatchObject({
      nonce: "n1",
      targetOrigin: ORIGIN,
      error: { code: "account_not_linked" },
    });
    expect((await link(bearer, payload.error.linkToken)).status).toBe(200);
  });

  it("refuses a session for another email and spends the token", async () => {
    const owner = await register("owner@example.com");
    const other = await register("other@example.com");
    stubGitHub("owner@example.com", 103);
    const linkToken = await desktopLinkToken();
    expect((await link(other, linkToken)).status).toBe(409);
    expect((await link(owner, linkToken)).status).toBe(400);
  });

  it("refuses a request without a session", async () => {
    await register("anonymous@example.com");
    stubGitHub("anonymous@example.com", 104);
    expect((await link("nobody", await desktopLinkToken())).status).toBe(401);
  });

  it("refuses an expired token", async () => {
    const bearer = await register("late@example.com");
    stubGitHub("late@example.com", 105);
    const linkToken = await desktopLinkToken();
    await env.AUTH_DB.prepare(
      "UPDATE verification SET expiresAt = ? WHERE identifier LIKE 'provider-link:%'",
    )
      .bind(new Date(Date.now() - 1_000).toISOString())
      .run();
    expect((await link(bearer, linkToken)).status).toBe(400);
  });

  it("offers nothing when the provider did not verify the email", async () => {
    await register("unverified@example.com");
    stubGitHub("unverified@example.com", 106, false);
    const refused = await desktopCallback();
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    expect(refused.searchParams.has("link_token")).toBe(false);
  });
});
