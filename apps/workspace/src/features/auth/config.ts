import { t } from "@/shared/i18n/translate";

const PRODUCTION_CLOUD_URL = "https://skriuw-v2-cloud.remcostoeten.workers.dev";

export type AuthConfiguration =
  | { available: true; baseUrl: string }
  | { available: false; reason: string };

export function resolveAuthConfiguration(
  raw: string | undefined,
  development: boolean,
): AuthConfiguration {
  const configured = raw?.trim();
  if (!configured) {
    return { available: true, baseUrl: PRODUCTION_CLOUD_URL };
  }

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return {
      available: false,
      get reason() {
        return t("auth.urlInvalid");
      },
    };
  }
  const localDevelopment = development && url.protocol === "http:" && url.hostname === "localhost";
  // The address is fixed by whoever builds the app, so any https Worker they name is theirs.
  if (!localDevelopment && url.protocol !== "https:") {
    return {
      available: false,
      get reason() {
        return t("auth.urlUntrusted");
      },
    };
  }
  return { available: true, baseUrl: url.origin };
}

const viteEnvironment = (
  import.meta as ImportMeta & {
    env?: { DEV?: boolean; VITE_SKRIUW_CLOUD_URL?: string };
  }
).env;

export const authConfiguration = resolveAuthConfiguration(
  viteEnvironment?.VITE_SKRIUW_CLOUD_URL,
  viteEnvironment?.DEV === true,
);
