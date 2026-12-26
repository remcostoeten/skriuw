export const sync = {
  couldNotStart: "Sync could not start: {{reason}}",
  stateRequestFailed: "the cloud workspace state request failed: {{status}}",
  stateResponseInvalid: "the cloud workspace state response was invalid",
  deferredChanges: {
    one: "1 change needs a newer version of Skriuw. It is stored on this device and appears after you update.",
    other:
      "{{formatted}} changes need a newer version of Skriuw. They are stored on this device and appear after you update.",
  },
  archiveIncomplete:
    "Part of this workspace needs a newer version of Skriuw. It appears after you update.",
  reconnectFailed: "cloud sync could not be re-established after {{attempts}} attempts",
  deviceMismatch: "cloud provisioning returned a different device identity",
  linkedElsewhere:
    "This local workspace is linked to another cloud workspace. Sign back into its original account and cloud environment, or open a fresh local workspace before linking a different account.",
  sessionExpired: "your Skriuw session expired; sign in again",
  deviceNotAllowed: "this device is not allowed to use cloud sync",
  cloudUnavailable: "Skriuw cloud is temporarily unavailable",
  setupRejected: "Skriuw cloud rejected the sync setup request",
  provisioningInvalid: "cloud provisioning response was invalid",
  notConfigured: "Cloud sync is not configured in this build.",
  unusableWorkspace: "the cloud returned an unusable workspace identity",
} as const;
