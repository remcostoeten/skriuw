import { useT } from "@/shared/i18n/use-t";
import { memo, useSyncExternalStore } from "react";
import { updateState } from "@/features/updates/update-state";
import { showToast } from "@/shared/ui/toast";

export const UpdatePill = memo(function UpdatePill() {
  const t = useT();
  const snapshot = useSyncExternalStore(updateState.subscribe, updateState.getSnapshot);
  if (!snapshot) return null;
  const { update, applying } = snapshot;
  const desktop = update.platform === "desktop";
  const action = desktop ? t("shell.restartToUpdate") : t("shell.reloadToUpdate");
  const idleLabel = update.version ? t("shell.updateTo", { version: update.version }) : action;
  const label = applying ? (desktop ? t("shell.restarting") : t("shell.reloading")) : idleLabel;

  return (
    <button
      type="button"
      data-update-pill
      disabled={applying}
      aria-label={
        update.version && !applying
          ? t("shell.actionToVersion", { action, version: update.version })
          : label
      }
      onClick={() => {
        void updateState.apply().catch((error) => {
          showToast({
            message: t("shell.updateApplyFailed"),
            description: error instanceof Error ? error.message : String(error),
          });
        });
      }}
      className="flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-popover/60 pr-3 pl-2.5 text-xs font-medium text-foreground/85 outline-none transition-[opacity,translate,scale,background-color,color] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] starting:-translate-y-1 starting:scale-95 starting:opacity-0 hover:bg-popover hover:text-foreground focus-visible:bg-popover focus-visible:text-theme-blue active:scale-[0.97] disabled:opacity-70"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-theme-blue" />
      {label}
    </button>
  );
});
