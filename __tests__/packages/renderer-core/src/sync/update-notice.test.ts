import { expect, test } from "vitest";
import type { SyncCapabilityView } from "../../../../../packages/renderer-core/src/contracts/workspace";
import { syncUpdateNotice } from "../../../../../packages/renderer-core/src/sync/update-notice";

const VIEW: SyncCapabilityView = {
  viewVersion: 1,
  ownCapability: 1,
  lowestPeerCapability: 1,
  peerCapabilityAt: 1,
  pauseAcceptedAt: null,
  deferred: 0,
  archiveIncomplete: null,
  newOperations: "locked_older_devices",
};

test("says nothing while nothing waits for an update", () => {
  expect(syncUpdateNotice(null)).toBeNull();
  expect(syncUpdateNotice(VIEW)).toBeNull();
});

test("counts the changes that wait, in the singular for one", () => {
  expect(syncUpdateNotice({ ...VIEW, deferred: 1 })).toBe(
    "1 change needs a newer version of Skriuw. It is stored on this device and appears after you update.",
  );
  expect(syncUpdateNotice({ ...VIEW, deferred: 3, archiveIncomplete: 7 })).toBe(
    "3 changes need a newer version of Skriuw. They are stored on this device and appear after you update.",
  );
});

test("names a workspace held in part", () => {
  expect(syncUpdateNotice({ ...VIEW, archiveIncomplete: 7 })).toBe(
    "Part of this workspace needs a newer version of Skriuw. It appears after you update.",
  );
});
