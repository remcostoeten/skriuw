import { useT } from "@/shared/i18n/use-t";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { createNote } from "@/features/notes/operations";
import { Button } from "@/shared/ui/button";
import { updateSettings } from "@/store/settings";
import { completeFirstRun, firstRunStep } from "./first-run-model";

type Props = {
  store: RendererStore;
};

/**
 * The short path after the preview workspace: one card that leads to the
 * user's own first note, skippable with Escape, and never shown again once
 * that note has words in it (ADR-0086).
 */
export function FirstRunPath({ store }: Props) {
  const t = useT();
  const step = useRendererSelector(store, firstRunStep);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const offered = step === "offer";

  function finish(): void {
    updateSettings(store, completeFirstRun(store.getState().settings));
  }

  useEffect(() => {
    if (step === "written") {
      updateSettings(store, completeFirstRun(store.getState().settings));
    }
  }, [step, store]);

  // Waits a frame so the editor's own focus on opening does not take it back.
  useEffect(() => {
    if (!offered) return;
    const frame = window.requestAnimationFrame(() => {
      primaryRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [offered]);

  if (step === null || step === "written") return null;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  }

  return (
    <div
      role="region"
      aria-label={t("onboarding.firstNote")}
      onKeyDown={onKeyDown}
      className="fixed right-4 bottom-20 z-40 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 rounded-xl border border-border bg-popover p-3 text-[13px] text-foreground shadow-md keyboard-open:hidden"
    >
      <p className="m-0" role="status">
        {offered ? t("onboarding.previewInvite") : t("onboarding.writeAnything")}
      </p>
      <div className="flex justify-end gap-2">
        <Button onClick={finish}>{offered ? t("onboarding.skip") : t("onboarding.done")}</Button>
        {offered && (
          <Button ref={primaryRef} variant="primary" onClick={() => createNote(store, null)}>
            {t("onboarding.writeFirstNote")}
          </Button>
        )}
      </div>
    </div>
  );
}
