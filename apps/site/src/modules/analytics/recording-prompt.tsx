"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useAnalytics } from "@spoar/sdk/react";
import { outlineButton } from "@/components/frame/control";
import {
  allowRecording,
  declineRecording,
  recordingState,
  subscribeRecording,
} from "./recording-consent";

export function RecordingPrompt() {
  const analytics = useAnalytics();
  const state = useSyncExternalStore(
    subscribeRecording,
    () => recordingState(analytics),
    () => "off",
  );

  if (state !== "ask") return null;

  return (
    <aside
      aria-labelledby="recording-prompt-title"
      className="fixed bottom-4 left-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-[10px] border border-line bg-hy-card p-4 text-sm"
    >
      <h2 id="recording-prompt-title" className="m-0 text-sm font-semibold text-ink-900">
        Record your visits?
      </h2>
      <p className="mt-1 mb-0 text-[13px] text-ink-500">
        It helps find broken or confusing parts of this website. Text and form fields are masked.{" "}
        <Link
          href="/privacy/"
          className="underline underline-offset-2 transition-colors hover:text-ink-900 focus-visible:text-ink-900 focus-visible:outline-none"
        >
          Privacy
        </Link>
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" className={outlineButton} onClick={() => allowRecording(analytics)}>
          Allow recording
        </button>
        <button type="button" className={outlineButton} onClick={declineRecording}>
          No thanks
        </button>
      </div>
    </aside>
  );
}
