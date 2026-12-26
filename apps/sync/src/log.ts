export type ErrorSource = "d1" | "other";

export type ErrorDescription = {
  errorName: string;
  errorSource: ErrorSource;
  errorCode?: string;
};

export type AuthLibraryLevel = "debug" | "info" | "warn" | "error";

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]);

const FIXED_ROUTES = new Map([
  ["/health", "health"],
  ["/catalog/ai/v1", "ai_catalog"],
  ["/v1/account", "account"],
  ["/v1/auth/desktop/complete", "auth_desktop_complete"],
  ["/v1/auth/desktop/start", "auth_desktop_start"],
  ["/v1/auth/link", "auth_link"],
  ["/v1/push/reminders", "push_reminders"],
  ["/v1/sync/provision", "sync_provision"],
  ["/v1/sync/state", "sync_state"],
]);

const AUTH_AREAS = new Set([
  "callback",
  "dash",
  "delete-user",
  "get-session",
  "list-sessions",
  "oauth-popup",
  "one-time-token",
  "revoke-other-sessions",
  "revoke-session",
  "revoke-sessions",
  "sign-in",
  "sign-out",
  "sign-up",
]);

const WORKSPACE_ACTIONS = new Map([
  ["acknowledge", "sync_acknowledge"],
  ["checkpoint", "sync_checkpoint"],
  ["chunks", "sync_chunk"],
  ["encryption", "sync_encryption"],
  ["events", "sync_events"],
  ["pull", "sync_pull"],
  ["push", "sync_push"],
]);

const REDACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  // An email address.
  [/[^\s@"'`()<>]+@[^\s@"'`()<>]+/g, "[email]"],
  // A web address, which can carry a token in its path or query.
  [/\bhttps?:\/\/[^\s"'`]+/g, "[url]"],
  // A quoted value interpolated into a message.
  [/"[^"]*"/g, '"[value]"'],
  // A long opaque run such as an id, a token or a digest.
  [/[A-Za-z0-9_-]{24,}/g, "[id]"],
];

/**
 * @name routeLabel
 * @description Names the route a path belongs to. Workspace ids, share ids,
 * digests and tokens travel in paths, so a log only ever carries the name.
 *
 * @example
 * routeLabel("/v1/workspaces/w_123/push"); // "sync_push"
 */
export function routeLabel(pathname: string): string {
  const fixed = FIXED_ROUTES.get(pathname);
  if (fixed) return fixed;
  const [, first, second, third, fourth] = pathname.split("/");
  if (first === "shares") return third === "images" ? "share_image" : "share_page";
  if (first === "api" && second === "auth") {
    return third && AUTH_AREAS.has(third) ? `auth_${third}` : "auth_other";
  }
  if (first !== "v1") return "unknown";
  if (second === "operator") return "operator";
  if (second === "shares") return "shares";
  if (second === "workspaces") return WORKSPACE_ACTIONS.get(fourth ?? "") ?? "unknown";
  return "unknown";
}

/**
 * @name describeError
 * @description Reduces a thrown value to fields that are safe to keep. The
 * message is dropped because it can quote the data that caused it.
 *
 * @example
 * describeError(new Error("D1_ERROR: no such table")).errorSource; // "d1"
 */
export function describeError(cause: unknown): ErrorDescription {
  if (!(cause instanceof Error)) return { errorName: "NonError", errorSource: "other" };
  const errorName = cause.name.slice(0, 64);
  const errorCode = /\bD1_[A-Z_]+/.exec(cause.message)?.[0];
  if (errorCode) return { errorName, errorSource: "d1", errorCode };
  return { errorName, errorSource: "other" };
}

/**
 * @name logRequest
 * @description One structured line per request, for the error-rate and latency views.
 *
 * @example
 * logRequest(request, response.status, Date.now() - started);
 */
export function logRequest(request: Request, status: number, durationMs: number): void {
  const entry = {
    event: "request",
    route: routeLabel(new URL(request.url).pathname),
    method: METHODS.has(request.method) ? request.method : "OTHER",
    status,
    durationMs,
  };
  if (status >= 500) console.error(entry);
  else console.log(entry);
}

/**
 * @name logFailure
 * @description Records a handled failure under a stable event name.
 *
 * @example
 * logFailure("workspace_purge_failed", error);
 */
export function logFailure(event: string, cause: unknown): void {
  console.error({ event, ...describeError(cause) });
}

/**
 * @name redactMessage
 * @description Removes addresses, quoted values and opaque ids from text a
 * library wrote, before it is logged.
 *
 * @example
 * redactMessage("User ada@example.com not found"); // "User [email] not found"
 */
export function redactMessage(message: string): string {
  return REDACTIONS.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    message,
  ).slice(0, 200);
}

/**
 * @name logAuthLibrary
 * @description The logger handed to Better Auth. Its extra arguments carry
 * emails and user records, so only the shape of an error among them survives.
 *
 * @example
 * betterAuth({ logger: { log: logAuthLibrary } });
 */
export function logAuthLibrary(
  level: AuthLibraryLevel,
  message: string,
  ...cause: unknown[]
): void {
  const line = { event: "auth_library", level, message: redactMessage(message) };
  const failure = cause.find((detail) => detail instanceof Error);
  const entry = failure ? { ...line, ...describeError(failure) } : line;
  if (level === "error") console.error(entry);
  else if (level === "warn") console.warn(entry);
  else console.log(entry);
}
