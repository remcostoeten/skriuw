import { OAUTH_PROVIDER_IDS, createAuth, type AuthEnv, type OAuthProviderId } from "./auth";

export type ProviderIdentity = {
  providerId: OAuthProviderId;
  accountId: string;
  email: string;
};

const LINK_TOKEN_LIFETIME_MS = 10 * 60 * 1_000;
const LINK_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const MAX_BODY_CHARACTERS = 256;
const NOT_LINKED = "account_not_linked";
const CALLBACK_PREFIX = "/api/auth/callback/";
const DESKTOP_COMPLETE_PATH = "/v1/auth/desktop/complete";
// Captures the JSON payload that Better Auth embeds in its popup completion page.
const POPUP_PAYLOAD_PATTERN = /(<script type="application\/json"[^>]*>)(.*?)(<\/script>)/s;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function linkIdentifier(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return `provider-link:${hex(new Uint8Array(digest))}`;
}

async function issueLinkToken(env: AuthEnv, identity: ProviderIdentity): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const auth = await createAuth(env);
  const { internalAdapter } = await auth.$context;
  await internalAdapter.createVerificationValue({
    identifier: await linkIdentifier(token),
    value: JSON.stringify(identity),
    expiresAt: new Date(Date.now() + LINK_TOKEN_LIFETIME_MS),
  });
  return token;
}

function withBody(response: Response, body: string): Response {
  return new Response(body, { status: response.status, headers: response.headers });
}

async function offerInRedirect(
  response: Response,
  env: AuthEnv,
  identity: ProviderIdentity,
): Promise<Response> {
  const location = response.headers.get("Location");
  if (!location) return response;
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const target = new URL(location, origin);
  if (
    target.origin !== origin ||
    target.pathname !== DESKTOP_COMPLETE_PATH ||
    target.searchParams.get("error") !== NOT_LINKED
  ) {
    return response;
  }
  target.searchParams.set("link_token", await issueLinkToken(env, identity));
  const headers = new Headers(response.headers);
  headers.set("Location", target.toString());
  return new Response(null, { status: response.status, headers });
}

async function offerInPopup(
  response: Response,
  env: AuthEnv,
  identity: ProviderIdentity,
): Promise<Response> {
  const html = await response.text();
  const payload = POPUP_PAYLOAD_PATTERN.exec(html)?.[2];
  if (!payload) return withBody(response, html);
  const message: { error?: { code?: string } } = JSON.parse(payload);
  if (message.error?.code !== NOT_LINKED) return withBody(response, html);
  const linkToken = await issueLinkToken(env, identity);
  const offered = JSON.stringify({ ...message, error: { ...message.error, linkToken } }).replace(
    /</g,
    "\\u003c",
  );
  return withBody(
    response,
    html.replace(
      POPUP_PAYLOAD_PATTERN,
      (_match, open: string, _payload: string, close: string) => `${open}${offered}${close}`,
    ),
  );
}

/**
 * @name offerProviderLink
 * @description Adds a one-time link token to a provider callback that Better
 * Auth refused because the email already has an unverified password account.
 * The identity must carry an email the provider itself verified.
 *
 * @example
 * return offerProviderLink(request, response, env, identity);
 */
export async function offerProviderLink(
  request: Request,
  response: Response,
  env: AuthEnv,
  identity: ProviderIdentity | null,
): Promise<Response> {
  if (!identity || !new URL(request.url).pathname.startsWith(CALLBACK_PREFIX)) return response;
  if (response.status === 302) return offerInRedirect(response, env, identity);
  if (response.headers.get("Content-Type")?.startsWith("text/html")) {
    return offerInPopup(response, env, identity);
  }
  return response;
}

function parseIdentity(raw: string): ProviderIdentity | null {
  const value: Partial<ProviderIdentity> = JSON.parse(raw);
  const providerId = OAUTH_PROVIDER_IDS.find((id) => id === value.providerId);
  if (!providerId || !value.accountId || !value.email) return null;
  return { providerId, accountId: value.accountId, email: value.email };
}

async function readLinkToken(request: Request): Promise<string | null> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARACTERS) return null;
  try {
    const body: { linkToken?: string } | null = JSON.parse(raw);
    const token = body?.linkToken;
    return typeof token === "string" && LINK_TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * @name handleProviderLinkRequest
 * @description Links the provider identity behind a one-time link token to the
 * signed-in account. The session proves the password and the token proves the
 * email, so both must name the same address. The email then counts as verified.
 *
 * @example
 * if (url.pathname === "/v1/auth/link") return handleProviderLinkRequest(request, env);
 */
export async function handleProviderLinkRequest(request: Request, env: AuthEnv): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    return Response.json({ error: "auth_not_configured" }, { status: 503 });
  }
  const auth = await createAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const token = await readLinkToken(request);
  if (!token) return Response.json({ error: "invalid_link_token" }, { status: 400 });

  const { internalAdapter } = await auth.$context;
  const stored = await internalAdapter.consumeVerificationValue(await linkIdentifier(token));
  const identity = stored && stored.expiresAt > new Date() ? parseIdentity(stored.value) : null;
  if (!identity) return Response.json({ error: "invalid_link_token" }, { status: 400 });
  if (identity.email !== session.user.email.toLowerCase()) {
    return Response.json({ error: "email_mismatch" }, { status: 409 });
  }

  const existing = await internalAdapter.findAccountByProviderId(
    identity.accountId,
    identity.providerId,
  );
  if (existing && existing.userId !== session.user.id) {
    return Response.json({ error: "already_linked" }, { status: 409 });
  }
  if (!existing) {
    await internalAdapter.linkAccount({
      providerId: identity.providerId,
      accountId: identity.accountId,
      userId: session.user.id,
    });
  }
  await internalAdapter.updateUser(session.user.id, { emailVerified: true });
  return Response.json({ provider: identity.providerId });
}
