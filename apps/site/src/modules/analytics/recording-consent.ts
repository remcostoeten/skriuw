import type { useAnalytics } from "@spoar/sdk/react";

export type RecordingClient = Pick<ReturnType<typeof useAnalytics>, "consent" | "isOptedOut">;

const declinedKey = "replay-declined";

/**
 * @name canAskToRecord
 * @description True while the visitor has not answered and recording could start: no opt-out, no
 * Do Not Track and no Global Privacy Control.
 *
 * @example
 * if (canAskToRecord(analytics)) showPrompt();
 */
export function canAskToRecord(client: RecordingClient) {
  if (client.consent.status() !== "unset" || client.isOptedOut()) return false;
  if (navigator.doNotTrack === "1") return false;
  if ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true) return false;
  try {
    return localStorage.getItem(declinedKey) === null;
  } catch {
    return false;
  }
}

/**
 * @name declineRecording
 * @description Remembers a no without `consent.revoke()`, which would also stop visit statistics.
 *
 * @example
 * declineRecording();
 */
export function declineRecording() {
  try {
    localStorage.setItem(declinedKey, "1");
  } catch {
    return;
  }
}
