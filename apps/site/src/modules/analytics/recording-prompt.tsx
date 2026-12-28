"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useAnalytics } from "@spoar/sdk/react";
import { outlineButton } from "@/components/frame/control";
import { canAskToRecord, declineRecording } from "./recording-consent";

function subscribe() {
  return () => undefined;
}

export function RecordingPrompt() {
  const analytics = useAnalytics();
  const askable = useSyncExternalStore(
    subscribe,
    () => canAskToRecord(analytics),
    () => false,
  );
  const [answered, setAnswered] = useState(false);

  if (!askable || answered) return null;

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
        <button
          type="button"
          className={outlineButton}
          onClick={() => {
            analytics.consent.grant();
            setAnswered(true);
          }}
        >
          Allow recording
        </button>
        <button
          type="button"
          className={outlineButton}
          onClick={() => {
            declineRecording();
            setAnswered(true);
          }}
        >
          No thanks
        </button>
      </div>
    </aside>
  );
}
