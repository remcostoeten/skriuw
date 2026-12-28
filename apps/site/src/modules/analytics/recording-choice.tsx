"use client";

import { useState, useSyncExternalStore } from "react";
import { useAnalytics } from "@spoar/sdk/react";
import { outlineButton } from "@/components/frame/control";

function subscribe() {
  return () => undefined;
}

export function RecordingChoice() {
  const analytics = useAnalytics();
  const granted = useSyncExternalStore(
    subscribe,
    () => analytics.consent.status() === "granted",
    () => false,
  );
  const [stopped, setStopped] = useState(false);

  if (stopped) {
    return <p role="status">Recording is off in this browser, and so are the page view counts.</p>;
  }
  if (!granted) return null;

  return (
    <p>
      <button
        type="button"
        className={outlineButton}
        onClick={() => {
          analytics.consent.revoke();
          setStopped(true);
        }}
      >
        Stop recording my visits
      </button>
    </p>
  );
}
