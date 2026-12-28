"use client";

import { useState, useSyncExternalStore } from "react";
import { useAnalytics } from "@spoar/sdk/react";
import { outlineButton } from "@/components/frame/control";
import { declineRecording, recordingState, subscribeRecording } from "./recording-consent";

export function RecordingChoice() {
  const analytics = useAnalytics();
  const state = useSyncExternalStore(
    subscribeRecording,
    () => recordingState(analytics),
    () => "off",
  );
  const [stopped, setStopped] = useState(false);

  if (stopped) {
    return <p role="status">Recording is off in this browser.</p>;
  }
  if (state !== "on") return null;

  return (
    <p>
      <button
        type="button"
        className={outlineButton}
        onClick={() => {
          declineRecording();
          setStopped(true);
        }}
      >
        Stop recording my visits
      </button>
    </p>
  );
}
