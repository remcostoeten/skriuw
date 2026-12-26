import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState, type ReactNode } from "react";
import {
  closeWindow,
  isWindowMaximized,
  minimizeWindow,
  onWindowResized,
  toggleMaximizeWindow,
} from "@/platform/desktop/window";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { cn } from "@skriuw/shared/helpers/cn";
import { noop } from "@skriuw/shared/helpers/noop";
import { CloseIcon, MaximizeIcon, MinusIcon, RestoreIcon } from "@/shared/icons/static";

type ControlButtonProps = {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
};

function runWindowAction(action: () => Promise<void>) {
  return () => {
    void action().catch(noop);
  };
}

function ControlButton({ label, onClick, className, children }: ControlButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 w-8 items-center justify-center text-sidebar-foreground/55 transition-colors hover:text-sidebar-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

type WindowControlsProps = {
  className?: string;
};

/**
 * The window runs with `decorations: false`, so the OS chrome (minimize /
 * maximize / close) is replaced by this cluster. It has no position of its
 * own: each top-level surface renders it flush in its header row (or anchors
 * it to its top-right corner) so layout reserves the space instead of every
 * surface padding around a floating overlay. The padding around the buttons
 * is a Tauri drag region, so the window can still be moved from here.
 */
export function WindowControls({ className }: WindowControlsProps) {
  if (!hasTauriRuntime()) return null;
  return <TauriWindowControls className={className} />;
}

function TauriWindowControls({ className }: WindowControlsProps) {
  const t = useT();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    function refresh() {
      isWindowMaximized()
        .then((value) => {
          if (active) setIsMaximized(value);
        })
        .catch(noop);
    }
    refresh();
    const unlisten = onWindowResized(refresh);
    return () => {
      active = false;
      void unlisten.then((fn) => fn());
    };
  }, []);

  return (
    <div
      data-tauri-drag-region
      className={cn("flex h-11 shrink-0 items-center gap-0.5 pl-3 pr-1", className)}
    >
      <ControlButton label={t("navigation.minimize")} onClick={runWindowAction(minimizeWindow)}>
        <MinusIcon size={14} />
      </ControlButton>
      <ControlButton
        label={isMaximized ? t("navigation.restore") : t("navigation.maximize")}
        onClick={runWindowAction(toggleMaximizeWindow)}
      >
        {isMaximized ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
      </ControlButton>
      <ControlButton
        label={t("navigation.close")}
        onClick={runWindowAction(closeWindow)}
        className="hover:bg-red-500/85 hover:text-white"
      >
        <CloseIcon size={14} />
      </ControlButton>
    </div>
  );
}
