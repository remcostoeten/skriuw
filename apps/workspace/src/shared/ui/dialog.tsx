import { useT } from "@/shared/i18n/use-t";
import { createContext, useCallback, useContext, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { CloseIcon } from "@/shared/icons/static";
import { addDragSample, dragVelocity, type DragSample } from "@/shared/touch/flick";
import { EASE_DRAWER, leaveFromGesture } from "@/shared/touch/gesture-exit";
import { haptic } from "@/shared/touch/haptics";
import { cn } from "@skriuw/shared/helpers/cn";
import { hasCoarsePointer } from "@/shared/viewport/queries";
import { bindOverlayBack } from "./overlay-history";
import { pullCloses, pullOffset } from "./dialog-pull";

type PullState = {
  pointerId: number;
  y: number;
  samples: DragSample[];
};

const SETTLE_MS = 200;
const PULL_EXIT_MS = 200;

type Props = {
  /** Whether the dialog is shown. */
  open: boolean;
  /** Called with `false` on Escape, backdrop click, the close button or a pull-down on touch. */
  onOpenChange: (open: boolean) => void;
  /** Heading text and the dialog's accessible name. */
  title: string;
  /** Dialog body. */
  children: ReactNode;
  /** Key handler for the dialog element. */
  onKeyDown?: (event: KeyboardEvent) => void;
  /** Lets callers veto the Escape-driven close (call `preventDefault`), e.g. while a child is mid-capture. */
  onCancel?: (event: Event) => void;
  /** Renders the title bar with its close button. */
  showHeader?: boolean;
  /** On a touch screen, leaves the first text field unfocused so the keyboard stays down until the user taps it. */
  keepKeyboardDown?: boolean;
  /** Extra class on the dialog element, e.g. for per-dialog sizing. */
  className?: string;
};

const DialogCloseContext = createContext<(() => void) | null>(null);

/**
 * Closes the enclosing dialog through the native element, synchronously
 * hiding it. Content that acts on the page as it closes (running a command,
 * opening a note) must use this rather than flipping the caller's open state,
 * so focus it moves elsewhere is not pulled back into the dialog.
 */
export function useDialogClose(): () => void {
  const close = useContext(DialogCloseContext);
  if (close === null) {
    throw new Error("useDialogClose must be called inside a <Dialog>.");
  }
  return close;
}

/**
 * Dependency-free modal built on the native `<dialog>` element, shown as a
 * manual popover so it stacks in the top layer without `showModal()`, which
 * makes WebKit restyle the whole document on every open and close. A
 * transparent blocker under it catches pointer input for the page, and the
 * dialog keeps Tab inside itself.
 * Renders nothing while closed and mounts its content fresh on every open;
 * callers own the open state, mirroring the CommandPalette contract.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  className,
  onKeyDown,
  onCancel,
  showHeader = true,
  keepKeyboardDown = false,
}: Props) {
  if (!open) {
    return null;
  }
  return (
    <DialogShell
      title={title}
      className={className}
      onClose={() => onOpenChange(false)}
      onKeyDown={onKeyDown}
      onCancel={onCancel}
      showHeader={showHeader}
      keepKeyboardDown={keepKeyboardDown}
    >
      {children}
    </DialogShell>
  );
}

type ShellProps = {
  title: string;
  children: ReactNode;
  className?: string;
  onClose: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onCancel?: (event: Event) => void;
  showHeader: boolean;
  keepKeyboardDown: boolean;
};

const TABBABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]';

function tabbables(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      element.closest("[inert]") === null &&
      element.getClientRects().length > 0,
  );
}

function keepTabInside(event: KeyboardEvent, dialog: HTMLElement): void {
  const items = tabbables(dialog);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  const inside = active instanceof Node && dialog.contains(active) && active !== dialog;
  if (!inside) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

const FIRST_CONTROL_SELECTOR =
  'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

// React's `autoFocus` runs while the dialog is still hidden and leaves no
// `autofocus` attribute for the platform to delegate to, so focus is placed
// here once the dialog shows: the first control in its body.
function focusFirstControl(
  dialog: HTMLElement,
  body: HTMLElement,
  keepKeyboardDown: boolean,
): void {
  const active = document.activeElement;
  const settled =
    active instanceof HTMLElement &&
    dialog.contains(active) &&
    active !== dialog &&
    active !== body;
  const first = settled ? active : body.querySelector<HTMLElement>(FIRST_CONTROL_SELECTOR);
  if (first && keepKeyboardDown && hasCoarsePointer() && opensKeyboard(first)) {
    dialog.focus();
    return;
  }
  if (!settled) {
    (first ?? dialog).focus();
  }
}

function opensKeyboard(element: HTMLElement): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    element.isContentEditable ||
    (element instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "range", "submit", "reset", "file", "color"].includes(
        element.type,
      ))
  );
}

function supportsPopover(element: HTMLElement): boolean {
  return typeof element.showPopover === "function";
}

function isPopoverOpen(element: HTMLElement): boolean {
  return supportsPopover(element) && element.matches(":popover-open");
}

function isTopmostOpenDialog(dialog: HTMLDialogElement): boolean {
  const open = document.querySelectorAll("dialog[open]");
  return open[open.length - 1] === dialog;
}

function DialogShell({
  title,
  children,
  className,
  onClose,
  onKeyDown,
  onCancel,
  showHeader,
  keepKeyboardDown,
}: ShellProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const blockerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const handlersRef = useRef({ onClose, onKeyDown, onCancel });
  const titleId = useId();

  useEffect(() => {
    handlersRef.current = { onClose, onKeyDown, onCancel };
  });

  // A focused search input swallows the native Escape-driven cancel to clear
  // itself (observed on WebKitGTK even when empty), so Escape must be handled
  // at keydown before input defaults. With that constraint the rest of the
  // dialog wiring attaches natively too, keeping one deterministic path.
  //
  // Escape only acts on the topmost open dialog, and a window-level fallback
  // covers keydowns that never bubble through this element: WebKitGTK moves
  // focus out of a modal once an autoplaying <video> starts, so Escape in a
  // stacked lightbox otherwise lands on the dialog underneath and closes it.
  useEffect(() => {
    const mounted = ref.current;
    const mountedBlocker = blockerRef.current;
    if (!mounted || !mountedBlocker) {
      return;
    }
    const dialog: HTMLDialogElement = mounted;
    const blocker: HTMLDivElement = mountedBlocker;
    function closeFromEscape(event: KeyboardEvent) {
      event.preventDefault();
      const cancelEvent = new Event("cancel", { cancelable: true });
      handlersRef.current.onCancel?.(cancelEvent);
      if (!cancelEvent.defaultPrevented) {
        dialog.close();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      handlersRef.current.onKeyDown?.(event);
      if (event.key === "Tab" && !event.defaultPrevented && isTopmostOpenDialog(dialog)) {
        keepTabInside(event, dialog);
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented || !isTopmostOpenDialog(dialog)) {
        return;
      }
      closeFromEscape(event);
    }
    function handleWindowKeyDown(event: KeyboardEvent) {
      if (
        (event.key !== "Escape" && event.key !== "Tab") ||
        event.defaultPrevented ||
        (event.target instanceof Node && dialog.contains(event.target)) ||
        !isTopmostOpenDialog(dialog)
      ) {
        return;
      }
      if (event.key === "Tab") {
        keepTabInside(event, dialog);
        return;
      }
      closeFromEscape(event);
    }
    function handleCancel(event: Event) {
      handlersRef.current.onCancel?.(event);
    }
    function hideLayers() {
      for (const layer of [dialog, blocker]) {
        if (isPopoverOpen(layer)) {
          layer.hidePopover();
        }
      }
    }
    function handleClose() {
      hideLayers();
      handlersRef.current.onClose();
    }
    function handlePointerDown(event: PointerEvent) {
      if (event.target === dialog) {
        dialog.close();
      }
    }
    function handleBlockerPointerDown(event: PointerEvent) {
      event.preventDefault();
      if (isTopmostOpenDialog(dialog)) {
        dialog.close();
      }
    }
    dialog.addEventListener("keydown", handleKeyDown);
    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("pointerdown", handlePointerDown);
    blocker.addEventListener("pointerdown", handleBlockerPointerDown);
    window.addEventListener("keydown", handleWindowKeyDown);
    if (supportsPopover(dialog)) {
      if (!isPopoverOpen(blocker)) {
        blocker.showPopover();
      }
      if (!dialog.open) {
        dialog.show();
      }
      if (!isPopoverOpen(dialog)) {
        dialog.showPopover();
      }
    } else if (!dialog.open) {
      dialog.showModal();
    }
    if (bodyRef.current) {
      focusFirstControl(dialog, bodyRef.current, keepKeyboardDown);
    }
    // On a phone the back gesture closes the dialog on top, through the
    // native close so the caller sees the same event as Escape.
    const releaseBack = bindOverlayBack(() => dialog.close());
    return () => {
      releaseBack();
      dialog.removeEventListener("keydown", handleKeyDown);
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      blocker.removeEventListener("pointerdown", handleBlockerPointerDown);
      window.removeEventListener("keydown", handleWindowKeyDown);
      hideLayers();
      // Only reclaim focus if it never left the dialog. Content that closes
      // itself and then focuses something else — a command opening a note —
      // has already placed the caret where the user wants it.
      const active = document.activeElement;
      const focusStillInside =
        active === null || active === document.body || dialog.contains(active);
      if (focusStillInside && previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  const close = useCallback(() => ref.current?.close(), []);

  // A touch on the grabber or the header pulls the dialog down with the
  // finger and closes it past the threshold, the way a native sheet does.
  // Only those two regions carry `touch-action: none`, so the body keeps
  // scrolling and the browser never claims the pull as a pan.
  const pullRef = useRef<PullState | null>(null);
  function onPullStart(event: ReactPointerEvent<HTMLElement>): void {
    if (event.pointerType !== "touch") {
      return;
    }
    pullRef.current = {
      pointerId: event.pointerId,
      y: event.clientY,
      samples: addDragSample([], event.clientY, event.timeStamp),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPullMove(event: ReactPointerEvent<HTMLElement>): void {
    const pull = pullRef.current;
    const dialog = ref.current;
    if (!pull || !dialog || event.pointerId !== pull.pointerId) {
      return;
    }
    pull.samples = addDragSample(pull.samples, event.clientY, event.timeStamp);
    dialog.classList.remove("dialog-settle");
    dialog.style.transform = `translateY(${pullOffset(event.clientY - pull.y)}px)`;
  }
  function onPullEnd(event: ReactPointerEvent<HTMLElement>, commit: boolean): void {
    const pull = pullRef.current;
    const dialog = ref.current;
    pullRef.current = null;
    if (!pull || !dialog || event.pointerId !== pull.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const travel = event.clientY - pull.y;
    const velocity = dragVelocity(addDragSample(pull.samples, event.clientY, event.timeStamp));
    if (commit && pullCloses(travel, velocity)) {
      haptic("select");
      const toScreenEdge = window.innerHeight - dialog.getBoundingClientRect().top;
      leaveFromGesture(dialog, {
        transform: `translateY(${pullOffset(travel) + toScreenEdge}px)`,
        durationMs: PULL_EXIT_MS,
        easing: EASE_DRAWER,
        onDone: () => dialog.close(),
      });
      dialog.animate(
        { opacity: 0 },
        { duration: PULL_EXIT_MS, easing: "ease", fill: "forwards", pseudoElement: "::backdrop" },
      );
      return;
    }
    dialog.classList.add("dialog-settle");
    dialog.style.transform = "";
    window.setTimeout(() => dialog.classList.remove("dialog-settle"), SETTLE_MS);
  }
  const pullHandlers = {
    onPointerDown: onPullStart,
    onPointerMove: onPullMove,
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => onPullEnd(event, true),
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => onPullEnd(event, false),
  };

  return createPortal(
    <DialogCloseContext.Provider value={close}>
      <div ref={blockerRef} className="dialog-blocker" popover="manual" aria-hidden="true" />
      <dialog
        ref={ref}
        popover="manual"
        aria-modal="true"
        tabIndex={-1}
        className={cn(
          "dialog inset-0 outline-none m-auto flex h-fit max-h-[calc(var(--viewport-height)*0.72)] w-[min(680px,calc(100vw-24px))] flex-col rounded-[calc(var(--radius)+4px)] border border-border bg-popover p-0 text-popover-foreground shadow-[0_16px_48px_hsl(var(--scrim)/0.4)] backdrop:bg-scrim/55",
          className,
        )}
        aria-labelledby={titleId}
      >
        <div className="dialog-grabber" aria-hidden="true" {...pullHandlers} />
        {showHeader ? (
          <header
            className="dialog-header flex items-center justify-between border-b border-border px-3.5 py-3"
            {...pullHandlers}
          >
            <h2 id={titleId} className="dialog-title m-0 text-sm font-semibold">
              {title}
            </h2>
            <button
              type="button"
              className="dialog-close flex cursor-pointer rounded-[var(--radius)] border-none bg-transparent p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t("settings.closeDialog")}
              onClick={close}
            >
              <CloseIcon size={16} />
            </button>
          </header>
        ) : (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        )}
        {/* flex-auto, not flex-1: WebKitGTK collapses basis-0 items inside an
            auto-height column, rendering every dialog body at zero height. */}
        <div ref={bodyRef} className="dialog-body min-h-0 flex-auto overflow-y-auto">
          {children}
        </div>
      </dialog>
    </DialogCloseContext.Provider>,
    document.body,
  );
}
