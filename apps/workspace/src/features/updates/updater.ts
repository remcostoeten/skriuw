import { t } from "@/shared/i18n/translate";
import { updateState } from "@/features/updates/update-state";
import { flushPendingWork } from "@/store/pending-work";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { updateInstallMethod } from "@/platform/runtime/commands";

export type UpdateOutcome =
  | { status: "unsupported" }
  | { status: "upToDate" }
  | { status: "available"; version: string; notes?: string[] }
  | { status: "packageManager"; version: string }
  | { status: "error"; message: string };

export type InstallProgress = {
  downloadedBytes: number;
  totalBytes: number | null;
};

let pendingUpdate: Update | null = null;

let checking: Promise<UpdateOutcome> | null = null;
let downloading: Promise<void> | null = null;
let installing: Promise<void> | null = null;
let reportProgress: ((progress: InstallProgress) => void) | null = null;
let installed = false;

/**
 * @name checkForUpdate
 * @description Asks the release feed whether a newer signed build exists for
 * this platform and remembers it for `installPendingUpdate`. A newer release
 * replaces a staged one unless it is already installing. Resolves to
 * `unsupported` outside the desktop shell and to `packageManager` when a
 * system package manager owns the install.
 *
 * @example
 * const outcome = await checkForUpdate();
 * if (outcome.status === "available") {
 *   showVersion(outcome.version);
 * }
 */
export async function checkForUpdate(): Promise<UpdateOutcome> {
  if (!hasTauriRuntime()) {
    return { status: "unsupported" };
  }
  checking ??= check()
    .then(async (update): Promise<UpdateOutcome> => {
      if (!update) {
        return pendingUpdate ? availableOutcome(pendingUpdate) : { status: "upToDate" };
      }
      const method = await updateInstallMethod().catch(() => "inApp" as const);
      if (method === "packageManager") {
        update.close().catch((error) => console.error("closing an unmanaged update failed", error));
        return { status: "packageManager", version: update.version };
      }
      if (pendingUpdate && (installing || pendingUpdate.version === update.version)) {
        update.close().catch((error) => console.error("closing a duplicate update failed", error));
        return availableOutcome(pendingUpdate);
      }
      replacePendingUpdate(update);
      return availableOutcome(update);
    })
    .catch((error): UpdateOutcome => ({
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    }))
    .finally(() => {
      checking = null;
    });
  return checking;
}

function availableOutcome(update: Update): UpdateOutcome {
  const notes = releaseHighlights(update.body);
  return notes.length > 0
    ? { status: "available", version: update.version, notes }
    : { status: "available", version: update.version };
}

/**
 * @name releaseHighlights
 * @description Turns release notes into short change lines, dropping headings
 * and conventional-commit prefixes.
 * @example
 * releaseHighlights("## Changes\n\n- feat(vim): add motions"); // ["Add motions"]
 */
export function releaseHighlights(notes: string | undefined, limit = 5): string[] {
  if (!notes) return [];
  return (
    notes
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^[-*] /.test(line))
      // strips the bullet and a `type(scope)!:` conventional-commit prefix
      .map((line) => line.replace(/^[-*]\s+(?:\w+(?:\([^)]*\))?!?:\s*)?/, ""))
      .filter((line) => line.length > 0)
      .slice(0, limit)
      .map((line) => line.charAt(0).toUpperCase() + line.slice(1))
  );
}

function replacePendingUpdate(next: Update): void {
  const previous = pendingUpdate;
  pendingUpdate = next;
  downloading = null;
  updateState.withdraw();
  previous?.close().catch((error) => console.error("closing a superseded update failed", error));
}

/**
 * @name preparePendingUpdate
 * @description Downloads the checked desktop release and offers a restart when it is ready.
 * @example
 * await preparePendingUpdate();
 */
export async function preparePendingUpdate(): Promise<void> {
  const update = pendingUpdate;
  if (!update) {
    throw new Error(t("settingsAbout.checkAgainBeforeInstalling"));
  }
  const progress: InstallProgress = { downloadedBytes: 0, totalBytes: null };
  downloading ??= update
    .download((event: DownloadEvent) => {
      if (event.event === "Started") {
        progress.totalBytes = event.data.contentLength ?? null;
      } else if (event.event === "Progress") {
        progress.downloadedBytes += event.data.chunkLength;
      }
      reportProgress?.({ ...progress });
    })
    .catch((error) => {
      downloading = null;
      throw error;
    });
  await downloading;
  if (!installing && pendingUpdate === update) {
    updateState.offer({
      platform: "desktop",
      version: update.version,
      notes: releaseHighlights(update.body),
      apply: () => installUpdate(update),
    });
  }
}

function installUpdate(update: Update): Promise<void> {
  if (installing) return installing;
  installing = finishUpdateInstall(update).finally(() => {
    installing = null;
  });
  return installing;
}

async function finishUpdateInstall(update: Update): Promise<void> {
  await preparePendingUpdate();
  await flushPendingWork();
  if (!installed) {
    await update.install();
    installed = true;
  }
  await flushPendingWork();
  await relaunch();
}

/**
 * @name installPendingUpdate
 * @description Downloads and installs the update found by the last
 * `checkForUpdate`, reporting download progress, then restarts Skriuw on the
 * new build. On Windows the installer closes the app itself before the restart
 * is reached.
 *
 * @example
 * await installPendingUpdate((progress) => setProgress(progress));
 */
export async function installPendingUpdate(
  onProgress: (progress: InstallProgress) => void,
): Promise<void> {
  const update = pendingUpdate;
  if (!update) {
    throw new Error(t("settingsAbout.checkAgainBeforeInstalling"));
  }
  if (updateState.getSnapshot()) {
    onProgress({ downloadedBytes: 1, totalBytes: 1 });
    await updateState.apply();
    return;
  }
  if (installing) return installing;
  reportProgress = onProgress;
  try {
    await installUpdate(update);
  } finally {
    reportProgress = null;
  }
}

/**
 * @name downloadPercentage
 * @description Converts install progress into a whole percentage, or `null`
 * while the download size is unknown.
 *
 * @example
 * downloadPercentage({ downloadedBytes: 512, totalBytes: 1024 }); // 50
 */
export function downloadPercentage(progress: InstallProgress): number | null {
  if (!progress.totalBytes) {
    return null;
  }
  return Math.min(100, Math.floor((progress.downloadedBytes / progress.totalBytes) * 100));
}

/**
 * @name describeUpdateOutcome
 * @description Renders an update check result as the status line shown under
 * the version in Settings > About.
 *
 * @example
 * describeUpdateOutcome({ status: "available", version: "0.55.0" });
 */
export function describeUpdateOutcome(outcome: UpdateOutcome): string {
  if (outcome.status === "unsupported") {
    return t("settingsAbout.updatesComeWithTheDesktopApp");
  }
  if (outcome.status === "upToDate") {
    return t("settingsAbout.youreOnTheLatestVersion");
  }
  if (outcome.status === "available") {
    return t("shell.versionAvailable", { version: outcome.version });
  }
  if (outcome.status === "packageManager") {
    return `${t("shell.versionAvailable", { version: outcome.version })} ${t("settingsAbout.updateThroughPackageManager")}`;
  }
  return outcome.message;
}
