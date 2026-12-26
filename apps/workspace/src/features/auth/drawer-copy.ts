import type { AuthCopyConfig } from "@remcostoeten/auth-drawer";
import { t } from "@/shared/i18n/translate";

/**
 * @name drawerCopy
 * @description The sign-in drawer's text in the active language. The package
 * has no copy setting for the name field, which stays English.
 *
 * @example
 * <AuthDrawer config={{ ui: { copy: drawerCopy() } }} />
 */
export function drawerCopy(): AuthCopyConfig {
  return {
    login: {
      title: t("auth.loginTitle"),
      subtitle: t("auth.loginSubtitle"),
      submit: t("auth.loginSubmit"),
      switchPrompt: t("auth.loginSwitchPrompt"),
      switchAction: t("auth.loginSwitchAction"),
    },
    register: {
      title: t("auth.registerTitle"),
      subtitle: t("auth.registerSubtitle"),
      submit: t("auth.registerSubmit"),
      switchPrompt: t("auth.registerSwitchPrompt"),
      switchAction: t("auth.loginSubmit"),
    },
    resetPassword: {
      title: t("auth.resetTitle"),
      subtitle: t("auth.resetSubtitle"),
      submit: t("auth.resetSubmit"),
      switchPrompt: t("auth.resetSwitchPrompt"),
      switchAction: t("auth.loginSubmit"),
    },
    fields: {
      email: { label: t("auth.email"), placeholder: t("auth.email") },
      password: { label: t("auth.password"), placeholder: t("auth.password") },
      confirmPassword: {
        label: t("auth.confirmPassword"),
        placeholder: t("auth.confirmPassword"),
      },
    },
    passwordToggle: { show: t("auth.showPassword"), hide: t("auth.hidePassword") },
    oauth: {
      divider: t("auth.oauthDivider"),
      continueWith: t("auth.continueWith", { provider: "{{provider}}" }),
      showAllSocial: t("auth.showAllSocial"),
      hideAllSocial: t("auth.hideAllSocial"),
    },
    forgotPassword: {
      label: t("auth.forgotPassword"),
      loading: t("auth.sending"),
      successNotice: t("auth.resetSent"),
    },
    rememberMe: { label: t("auth.rememberMe") },
    footer: {
      segments: [
        { type: "text", value: t("auth.legalPrefix") },
        { type: "link", label: t("auth.legalTerms"), href: "#" },
        { type: "text", value: t("auth.legalJoin") },
        { type: "link", label: t("auth.legalPrivacy"), href: "#" },
        { type: "text", value: t("auth.legalSuffix") },
      ],
    },
    trigger: {
      title: t("auth.drawerTitle"),
      open: t("auth.drawerOpen"),
      close: t("auth.drawerClose"),
    },
    close: { ariaLabel: t("auth.closeDialog") },
    validation: {
      emailRequired: t("auth.emailRequired"),
      passwordRequired: t("auth.passwordRequired"),
      confirmRequired: t("auth.confirmRequired"),
      passwordsMatch: t("auth.passwordsMatch"),
      passwordsMismatch: t("auth.passwordsMismatch"),
    },
    errors: {
      required: t("auth.errorRequired"),
      invalid_email: t("auth.errorInvalidEmail"),
      weak_password: t("auth.errorWeakPassword"),
      password_mismatch: t("auth.passwordsMismatch"),
      invalid_credentials: t("auth.errorInvalidCredentials"),
      email_not_verified: t("auth.errorEmailNotVerified"),
      email_taken: t("auth.errorEmailTaken"),
      user_not_found: t("auth.errorUserNotFound"),
      provider_unavailable: t("auth.errorProviderUnavailable"),
      oauth_cancelled: t("auth.cancelled"),
      popup_blocked: t("auth.errorPopupBlocked"),
      rate_limited: t("auth.errorRateLimited"),
      network_error: t("auth.errorNetwork"),
      server_error: t("auth.errorServer"),
      unknown: t("auth.errorUnknown"),
    },
  };
}
