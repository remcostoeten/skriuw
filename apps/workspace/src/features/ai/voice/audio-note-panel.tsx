import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

type Props = {
  label: string;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
};

/** The floating surface both the recorder and the transcript review sit on. */
export function AudioNotePanel({ label, onKeyDown, children }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);
  return createPortal(
    <div
      ref={panelRef}
      tabIndex={-1}
      role="region"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="fixed bottom-6 left-1/2 z-50 flex w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2 rounded-xl border border-border bg-popover px-3 py-2.5 text-[13px] text-foreground shadow-md outline-none"
    >
      {children}
    </div>,
    document.body,
  );
}
