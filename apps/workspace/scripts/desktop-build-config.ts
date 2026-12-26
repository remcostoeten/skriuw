import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type TauriConfig = { app: { security: { csp: string } } };

type BuildConfig = {
  bundle: { createUpdaterArtifacts: boolean };
  app?: { security: { csp: string } };
};

/**
 * @name desktopBuildConfig
 * @description The Tauri config merge for a local desktop build. A build
 * compiled for its own sync Worker also needs that origin in the page's
 * content policy, which otherwise names only the hosted Workers.
 *
 * @example
 * desktopBuildConfig(tauriConfig, "https://sync.example.net");
 */
export function desktopBuildConfig(
  tauriConfig: TauriConfig,
  cloudUrl: string | undefined,
): BuildConfig {
  const merge: BuildConfig = { bundle: { createUpdaterArtifacts: false } };
  const configured = cloudUrl?.trim();
  if (!configured) return merge;
  const url = new URL(configured);
  if (url.protocol !== "https:") return merge;
  const csp = tauriConfig.app.security.csp.replace("connect-src ", `connect-src ${url.origin} `);
  return { ...merge, app: { security: { csp } } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tauriConfig: TauriConfig = JSON.parse(
    readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
  );
  process.stdout.write(
    JSON.stringify(desktopBuildConfig(tauriConfig, process.env.VITE_SKRIUW_CLOUD_URL)),
  );
}
