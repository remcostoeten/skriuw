import { t } from "@/shared/i18n/translate";
import { checkForUpdate, preparePendingUpdate } from "@/features/updates/updater";
import { updateState } from "@/features/updates/update-state";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { scheduleIdle } from "@/shared/scheduling/idle";
import { showToast } from "@/shared/ui/toast";

const STARTUP_CHECK_DELAY_MS = 20_000;
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let announcedVersion: string | null = null;

function announceReadyUpdate(): void {
  const ready = updateState.getSnapshot()?.update;
  if (!ready?.version || ready.version === announcedVersion) return;
  announcedVersion = ready.version;
  showToast({
    message: t("shell.updateReady", { version: ready.version }),
    description: ready.notes?.length ? ready.notes.join(" · ") : undefined,
    durationMs: 15_000,
    action: {
      label: t("shell.restart"),
      undoShortcut: false,
      run: () => {
        void updateState.apply().catch((error) => {
          showToast({
            message: t("shell.updateApplyFailed"),
            description: error instanceof Error ? error.message : String(error),
          });
        });
      },
    },
  });
}

/**
 * @name scheduleStartupUpdateCheck
 * @description Checks for and downloads a desktop update after the workspace is
 * interactive and every few hours after, then announces the ready version.
 * @example
 * useEffect(() => scheduleStartupUpdateCheck(), []);
 */
export function scheduleStartupUpdateCheck(): () => void {
  if (!hasTauriRuntime()) return () => {};
  let cancelled = false;
  let cancelIdle: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout>;

  function run(): void {
    cancelIdle = scheduleIdle(() => {
      void checkForUpdate()
        .then(async (outcome) => {
          if (cancelled || outcome.status !== "available") return;
          await preparePendingUpdate();
          if (!cancelled) announceReadyUpdate();
        })
        .catch((error) => {
          if (!cancelled) {
            showToast({
              message: t("shell.updateDownloadFailed"),
              description: error instanceof Error ? error.message : String(error),
            });
          }
        })
        .finally(() => {
          if (!cancelled) timer = setTimeout(run, RECHECK_INTERVAL_MS);
        });
    }, 5_000);
  }

  timer = setTimeout(run, STARTUP_CHECK_DELAY_MS);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    cancelIdle?.();
  };
}
