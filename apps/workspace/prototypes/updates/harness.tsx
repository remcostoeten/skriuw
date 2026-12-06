import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { AppProviders } from "@/app/providers";
import { bindSettingsToRoot } from "@/features/settings/apply-settings";
import { AppIcon, type AppIconName } from "@/shared/icons/app-icon";
import { SkriuwLogo } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { showToast, ToastHost } from "@/shared/ui/toast";
import "@remcostoeten/notifier/styles";
import "@/styles.css";
import "./picker.css";
import "./updates.css";
import { configureBridge, invoke } from "../../e2e/bridge-mock";
import { createWorkflowSnapshot } from "../../e2e/fixture";

Object.defineProperty(window, "__TAURI_INTERNALS__", {
  value: { invoke, transformCallback: () => 0, unregisterCallback: () => undefined },
});
const snapshot = createWorkflowSnapshot();
configureBridge(snapshot);
const store = createRendererStore(createInitialState(snapshot, []));
bindSettingsToRoot(store, document.documentElement);

const CURRENT_VERSION = "0.56.3";
const NEXT_VERSION = "0.57.0";
const RAIL: readonly AppIconName[] = ["notes", "journal", "tasks", "tags", "people", "trash"];

type Platform = "desktop" | "web";
type Phase =
  | { kind: "idle" }
  | { kind: "downloading"; percent: number }
  | { kind: "ready" }
  | { kind: "applying" };

type UpdateProps = {
  platform: Platform;
  phase: Phase;
  version: string;
  onApply: () => void;
};

function actionLabel(platform: Platform): string {
  return platform === "desktop" ? "Restart to update" : "Reload to update";
}

function busyLabel(platform: Platform): string {
  return platform === "desktop" ? "Restarting…" : "Reloading…";
}

function isReady(phase: Phase): boolean {
  return phase.kind === "ready" || phase.kind === "applying";
}

function SwapLabel({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (text === shown) return;
    ref.current?.setAttribute("data-swapping", "");
    const timer = window.setTimeout(() => {
      setShown(text);
      ref.current?.removeAttribute("data-swapping");
    }, 120);
    return () => window.clearTimeout(timer);
  }, [text, shown]);
  return (
    <span ref={ref} className="update-label">
      {shown}
    </span>
  );
}

function ReadyDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "update-dot absolute h-1.5 w-1.5 rounded-full bg-theme-blue shadow-[0_0_0_2px_hsl(var(--sidebar-background))]",
        className,
      )}
    />
  );
}

type FrameProps = {
  railSlot?: ReactNode;
  titleSlot?: ReactNode;
  settingsMarker?: boolean;
  settingsOpen?: boolean;
  onSettings?: () => void;
  overlay?: ReactNode;
};

function Frame({
  railSlot,
  titleSlot,
  settingsMarker,
  settingsOpen,
  onSettings,
  overlay,
}: FrameProps) {
  return (
    <div className="flex h-full bg-theme-editor">
      <nav
        aria-label="Primary"
        className="relative flex w-14 shrink-0 flex-col items-center gap-1 border-r border-sidebar-border bg-sidebar py-3 text-sidebar-foreground/52"
      >
        <span className="mb-3 text-foreground">
          <SkriuwLogo size={22} />
        </span>
        {RAIL.map((name) => (
          <span
            key={name}
            className={
              name === "notes"
                ? "grid size-9 place-items-center rounded-lg bg-sidebar-accent/75 text-sidebar-accent-foreground"
                : "grid size-9 place-items-center"
            }
          >
            <AppIcon name={name} size={18} />
          </span>
        ))}
        <div className="mt-auto flex flex-col items-center gap-1">
          {railSlot}
          <button
            type="button"
            aria-label={settingsMarker ? "Settings, update ready" : "Settings"}
            aria-expanded={settingsOpen}
            onClick={onSettings}
            className={cn(
              "update-press relative grid size-9 place-items-center rounded-lg outline-none focus-visible:shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.35)]",
              settingsOpen
                ? "bg-sidebar-accent/75 text-sidebar-accent-foreground"
                : "hover:bg-sidebar-accent/50 hover:text-sidebar-foreground/90",
            )}
          >
            <AppIcon name="settings" size={18} />
            {settingsMarker ? <ReadyDot className="top-[7px] right-[7px]" /> : null}
          </button>
        </div>
        {overlay}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-theme-divider px-4">
          <span className="text-[13px] text-muted-foreground">Projects / Alpha note</span>
          {titleSlot}
        </header>
        <article className="mx-auto w-full max-w-[680px] px-8 py-14">
          <h1 className="mb-5 text-[28px] font-semibold tracking-[-0.02em] text-foreground">
            Alpha note
          </h1>
          <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-foreground/85">
            <p>
              The import bug is down to one case: a folder name with a trailing space. The fix is
              small, but the test needs a real folder on disk, so it goes into the native suite.
            </p>
            <p>
              Keep the release notes short this time. Three lines for the features, one for the
              fixes, and a link to the changelog for everything else.
            </p>
            <p>
              Next week: column resizing, then the calendar import. Nothing else until both ship.
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}

function RailVariant({ platform, phase, onApply }: UpdateProps) {
  const ready = isReady(phase);
  const applying = phase.kind === "applying";
  return (
    <Frame
      railSlot={
        ready ? (
          <button
            type="button"
            onClick={onApply}
            disabled={applying}
            aria-label={`${actionLabel(platform)} to ${NEXT_VERSION}`}
            className="update-enter update-press update-tip-host relative grid size-9 place-items-center rounded-lg text-theme-blue outline-none hover:bg-sidebar-accent/50 focus-visible:shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.35)] disabled:opacity-60"
          >
            <AppIcon name="sync" size={18} className={applying ? "animate-spin" : undefined} />
            <span className="update-tip absolute left-[calc(100%+10px)] top-1/2 z-10 -mt-[13px] flex h-[26px] items-center whitespace-nowrap rounded-md border border-border bg-popover px-2 text-[12px] font-medium text-popover-foreground shadow-sm">
              <SwapLabel text={applying ? busyLabel(platform) : actionLabel(platform)} />
            </span>
          </button>
        ) : null
      }
    />
  );
}

function TitleBarVariant({ platform, phase, onApply }: UpdateProps) {
  const applying = phase.kind === "applying";
  return (
    <Frame
      titleSlot={
        isReady(phase) ? (
          <button
            type="button"
            onClick={onApply}
            disabled={applying}
            aria-label={`${actionLabel(platform)} to ${NEXT_VERSION}`}
            className="update-enter update-press flex h-7 items-center gap-2 rounded-full border border-border bg-popover/60 pr-3 pl-2.5 text-[12px] font-medium text-foreground/85 outline-none hover:bg-popover hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.35)] disabled:opacity-70"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-theme-blue" />
            <SwapLabel text={applying ? busyLabel(platform) : actionLabel(platform)} />
          </button>
        ) : null
      }
    />
  );
}

function SettingsDotVariant({ platform, phase, version, onApply }: UpdateProps) {
  const [open, setOpen] = useState(false);
  const ready = isReady(phase);
  const applying = phase.kind === "applying";
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
  return (
    <Frame
      settingsMarker={ready}
      settingsOpen={open}
      onSettings={() => setOpen((value) => !value)}
      overlay={
        open ? (
          <div
            role="dialog"
            aria-label="About Skriuw"
            className="update-panel absolute bottom-3 left-[calc(100%+8px)] z-10 w-[260px] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-lg"
          >
            <p className="text-[13px] font-semibold">Skriuw {version}</p>
            <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
              {ready
                ? `Version ${NEXT_VERSION} is ready.`
                : phase.kind === "downloading"
                  ? `Downloading ${NEXT_VERSION}… ${phase.percent}%`
                  : "You're on the latest version."}
            </p>
            {ready ? (
              <button
                type="button"
                onClick={onApply}
                disabled={applying}
                className="update-press mt-3 flex h-8 w-full items-center justify-center rounded-lg bg-accent-ink text-[12.5px] font-medium text-accent-ink-foreground outline-none focus-visible:shadow-[0_0_0_2px_hsl(var(--foreground)/0.35)] disabled:opacity-70"
              >
                <SwapLabel text={applying ? busyLabel(platform) : actionLabel(platform)} />
              </button>
            ) : null}
          </div>
        ) : null
      }
    />
  );
}

const VARIANTS = [
  { name: "Rail button", Component: RailVariant },
  { name: "Title bar pill", Component: TitleBarVariant },
  { name: "Settings dot", Component: SettingsDotVariant },
] as const;

function initialVariant(): number {
  const requested = Number.parseInt(new URLSearchParams(location.search).get("v") ?? "", 10);
  return requested >= 1 && requested <= VARIANTS.length ? requested - 1 : 0;
}

function Harness() {
  const [current, setCurrent] = useState(initialVariant);
  const [platform, setPlatform] = useState<Platform>("desktop");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [version, setVersion] = useState(CURRENT_VERSION);
  const [relaunching, setRelaunching] = useState(false);
  const timers = useRef<number[]>([]);
  const dismissToast = useRef<(() => void) | null>(null);

  function later(run: () => void, ms: number): void {
    timers.current.push(window.setTimeout(run, ms));
  }

  function clearTimers(): void {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
  }

  useEffect(() => clearTimers, []);

  function apply(): void {
    dismissToast.current?.();
    setPhase({ kind: "applying" });
    later(() => setRelaunching(true), 900);
    later(() => {
      setVersion(NEXT_VERSION);
      setPhase({ kind: "idle" });
      setRelaunching(false);
    }, 1300);
  }

  function announceReady(target: Platform): void {
    setPhase({ kind: "ready" });
    dismissToast.current = showToast({
      message: `Skriuw ${NEXT_VERSION} is ready.`,
      description:
        target === "desktop"
          ? "It is downloaded. Restarting takes a few seconds."
          : "Reload to switch to the new version.",
      action: { label: target === "desktop" ? "Restart" : "Reload", run: apply },
      durationMs: 15_000,
    });
  }

  function simulateRelease(): void {
    if (phase.kind !== "idle" || version === NEXT_VERSION) return;
    if (platform === "web") {
      announceReady("web");
      return;
    }
    for (let step = 1; step <= 20; step += 1) {
      later(() => setPhase({ kind: "downloading", percent: step * 5 }), step * 110);
    }
    later(() => announceReady("desktop"), 21 * 110);
  }

  function reset(): void {
    dismissToast.current?.();
    clearTimers();
    setPhase({ kind: "idle" });
    setVersion(CURRENT_VERSION);
    setRelaunching(false);
  }

  function select(index: number): void {
    if (index < 0 || index >= VARIANTS.length) return;
    const url = new URL(location.href);
    url.searchParams.set("v", String(index + 1));
    history.replaceState(null, "", url);
    setCurrent(index);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const number = Number.parseInt(event.key, 10);
      if (number >= 1 && number <= VARIANTS.length) select(number - 1);
      else if (event.key === "u") simulateRelease();
      else if (event.key === "r") reset();
      else if (event.key === "d") setPlatform("desktop");
      else if (event.key === "w") setPlatform("web");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const variant = VARIANTS[current]!;
  const status =
    phase.kind === "downloading"
      ? `Downloading ${phase.percent}%`
      : phase.kind === "ready"
        ? "Ready"
        : phase.kind === "applying"
          ? "Applying"
          : `v${version}`;

  return (
    <div className="h-full">
      <div className="update-relaunch h-full" data-hidden={relaunching ? "" : undefined}>
        <variant.Component platform={platform} phase={phase} version={version} onApply={apply} />
      </div>
      <Picker
        position="top"
        label="Prototype variants"
        items={VARIANTS.map(({ name }) => name)}
        current={current}
        onSelect={select}
      />
      <nav className="proto-picker" data-position="top-second" aria-label="Simulation">
        {(["desktop", "web"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className="proto-picker-item"
            data-active={platform === value ? "" : undefined}
            aria-pressed={platform === value}
            onClick={() => setPlatform(value)}
          >
            {value === "desktop" ? "Desktop" : "Web"}
          </button>
        ))}
        <span className="proto-picker-divider" aria-hidden="true" />
        <button type="button" className="proto-picker-item" onClick={simulateRelease}>
          Ship {NEXT_VERSION}
        </button>
        <button type="button" className="proto-picker-item" onClick={reset}>
          Reset
        </button>
        <span className="proto-picker-divider" aria-hidden="true" />
        <span className="proto-picker-item tabular-nums" aria-live="polite">
          {status}
        </span>
      </nav>
      <ToastHost />
    </div>
  );
}

type PickerProps = {
  position: "top" | "top-second";
  label: string;
  items: readonly string[];
  current: number;
  onSelect: (index: number) => void;
};

function Picker({ position, label, items, current, onSelect }: PickerProps) {
  const highlightRef = useRef<HTMLSpanElement>(null);
  const pickerRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useLayoutEffect(() => {
    function move(): void {
      const button = itemRefs.current[current];
      const highlight = highlightRef.current;
      if (!button || !highlight) return;
      highlight.style.width = `${button.offsetWidth}px`;
      highlight.style.transform = `translateX(${button.offsetLeft}px)`;
    }
    move();
    window.addEventListener("resize", move);
    return () => window.removeEventListener("resize", move);
  }, [current]);

  useEffect(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => pickerRef.current?.setAttribute("data-ready", "")),
    );
  }, []);

  return (
    <nav ref={pickerRef} className="proto-picker" data-position={position} aria-label={label}>
      <span ref={highlightRef} className="proto-picker-highlight" aria-hidden="true" />
      {items.map((name, index) => (
        <button
          key={name}
          ref={(element) => {
            itemRefs.current[index] = element;
          }}
          type="button"
          className="proto-picker-item"
          data-active={index === current ? "" : undefined}
          aria-current={index === current ? "true" : undefined}
          onClick={() => onSelect(index)}
        >
          {index + 1}. {name}
        </button>
      ))}
    </nav>
  );
}

const container = document.getElementById("root");
if (!container) throw new Error("missing root container");
createRoot(container).render(
  <AppProviders store={store}>
    <Harness />
  </AppProviders>,
);
