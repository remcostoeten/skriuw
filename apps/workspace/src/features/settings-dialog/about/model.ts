import { t } from "@/shared/i18n/translate";
import { getVersion } from "@tauri-apps/api/app";

export type AboutLink = {
  id: string;
  label: string;
  description: string;
  url: string;
};

export const ABOUT_LINKS: readonly AboutLink[] = [
  {
    id: "repository",
    get label() {
      return t("settingsAbout.sourceRepository");
    },
    get description() {
      return t("settingsAbout.browseTheCodeAndOpenPull");
    },
    url: "https://github.com/remcostoeten/skriuw",
  },
  {
    id: "changelog",
    get label() {
      return t("settingsAbout.changelog");
    },
    get description() {
      return t("settingsAbout.seeWhatChangedInEachRelease");
    },
    url: "https://github.com/remcostoeten/skriuw/releases",
  },
  {
    id: "issues",
    get label() {
      return t("settingsAbout.reportAnIssue");
    },
    get description() {
      return t("settingsAbout.fileABugOrRequestA");
    },
    url: "https://github.com/remcostoeten/skriuw/issues/new",
  },
];

/**
 * Reads the packaged application version. Falls back to a stable label when the
 * Tauri host is unavailable (e.g. the browser e2e harness).
 */
export function readAppVersion(): Promise<string> {
  return getVersion().catch(() => "dev");
}
