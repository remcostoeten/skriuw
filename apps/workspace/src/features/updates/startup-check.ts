import { checkForUpdate, preparePendingUpdate } from "@/features/updates/updater";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { scheduleIdle } from "@/shared/scheduling/idle";
import { showToast } from "@/shared/ui/toast";

const STARTUP_CHECK_DELAY_MS = 20_000;

/**
 * @name scheduleStartupUpdateCheck
 * @description Checks for and downloads a desktop update after the workspace is interactive.
 * @example
 * useEffect(() => scheduleStartupUpdateCheck(), []);
 */
export function scheduleStartupUpdateCheck(): () => void {
  if (!hasTauriRuntime()) return () => {};
  let cancelled = false;
  let cancelIdle: (() => void) | null = null;
  const timer = setTimeout(() => {
    cancelIdle = scheduleIdle(() => {
      void checkForUpdate()
        .then(async (outcome) => {
          if (!cancelled && outcome.status === "available") await preparePendingUpdate();
        })
        .catch((error) => {
          if (!cancelled) {
            showToast({
              message: "Could not download the update.",
              description: error instanceof Error ? error.message : String(error),
            });
          }
        });
    }, 5_000);
  }, STARTUP_CHECK_DELAY_MS);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    cancelIdle?.();
  };
}
