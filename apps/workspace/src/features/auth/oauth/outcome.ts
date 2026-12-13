import type { AuthResult, OAuthProvider } from "@remcostoeten/auth-drawer";

export type OAuthFailureCode =
  | "oauth_cancelled"
  | "popup_blocked"
  | "provider_unavailable"
  | "network_error"
  | "server_error";

export type OAuthFailure = {
  success: false;
  code: OAuthFailureCode;
  message: string;
  linkToken?: string;
};

export type OAuthOutcome = { success: true; token: string } | OAuthFailure;

export const OAUTH_TIMEOUT_MS = 5 * 60 * 1000;

export function oauthFailure(code: OAuthFailureCode, message: string): OAuthFailure {
  return { success: false, code, message };
}

/**
 * @name providerRefusal
 * @description Builds the failure for a provider error code. A link token
 * means the provider can be connected once the user signs in with a password.
 *
 * @example
 * providerRefusal("account_not_linked", linkToken);
 */
export function providerRefusal(code?: string, linkToken?: string): OAuthFailure {
  const failure = oauthFailure("provider_unavailable", providerErrorMessage(code));
  if (code !== "account_not_linked" || !linkToken) return failure;
  return {
    ...failure,
    message:
      "This email already has a Skriuw account. Sign in below with your password to connect it.",
    linkToken,
  };
}

/**
 * @name providerErrorMessage
 * @description Explains the error code the cloud service returns when a
 * provider sign-in does not end in a session.
 *
 * @example
 * providerErrorMessage("account_not_linked");
 */
export function providerErrorMessage(code?: string): string {
  switch (code) {
    case "account_not_linked":
      return "This email already has a Skriuw account. Sign in with your email and password.";
    case "access_denied":
      return "Sign-in was cancelled at the provider.";
    case "email_not_found":
      return "The provider did not share an email address. Sign in with email instead.";
    default:
      return "The provider sign-in failed. Try again.";
  }
}

/**
 * @name oauthFailureResult
 * @description Maps a failed OAuth outcome onto the result shape the sign-in
 * drawer renders under the provider buttons.
 *
 * @example
 * return oauthFailureResult(outcome, "github");
 */
export function oauthFailureResult(outcome: OAuthFailure, provider?: OAuthProvider): AuthResult {
  return {
    success: false,
    error: {
      code: outcome.code,
      message: outcome.message,
      target: "oauth",
      provider,
      retryable: true,
    },
  };
}
