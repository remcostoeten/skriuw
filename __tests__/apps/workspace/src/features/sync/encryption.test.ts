import assert from "node:assert/strict";
import { test } from "vitest";

import type { WorkspaceEncryptionState } from "@/platform/runtime/commands";
import type { WorkspaceSyncStatus } from "@skriuw/renderer-core/bridge/port";
import {
  canEnableEncryption,
  encryptionDescription,
  encryptionKeyRequired,
  encryptionStage,
} from "@/features/sync/encryption";

const UP_TO_DATE: WorkspaceSyncStatus = { state: "upToDate" };

function state(overrides: Partial<WorkspaceEncryptionState> = {}): WorkspaceEncryptionState {
  return {
    enabled: false,
    linked: true,
    keyId: null,
    sealedCheckpointAt: null,
    ...overrides,
  };
}

test("an unlinked workspace has nothing to encrypt", () => {
  assert.equal(encryptionStage(null, UP_TO_DATE, null), "unlinked");
  assert.equal(encryptionStage(state({ linked: false }), UP_TO_DATE, null), "unlinked");
  assert.equal(canEnableEncryption(state({ linked: false }), UP_TO_DATE), false);
});

test("a linked plaintext workspace offers encryption", () => {
  assert.equal(encryptionStage(state(), UP_TO_DATE, null), "off");
  assert.equal(canEnableEncryption(state(), UP_TO_DATE), true);
  assert.match(encryptionDescription("off"), /readable by the sync service/);
});

test("a freshly revealed recovery code outranks every other stage", () => {
  assert.equal(encryptionStage(state({ enabled: true }), UP_TO_DATE, "AAAA-BBBB"), "revealed");
  assert.match(encryptionDescription("revealed"), /never shown again/);
  assert.match(encryptionDescription("on"), /cannot be recovered/);
});

test("a device holding the key reads as encrypted", () => {
  assert.equal(
    encryptionStage(state({ enabled: true, keyId: "0f1e2d3c4b5a6978" }), UP_TO_DATE, null),
    "on",
  );
  assert.equal(canEnableEncryption(state({ enabled: true }), UP_TO_DATE), false);
});

test("a keyless device parked by the cycle asks for the recovery code", () => {
  const blocked: WorkspaceSyncStatus = {
    state: "blocked",
    reason: "encryption_key_required",
    detail: "another device encrypted this workspace",
  };
  assert.equal(encryptionKeyRequired(blocked), true);
  assert.equal(encryptionStage(state(), blocked, null), "locked");
  assert.match(encryptionDescription("locked"), /recovery code/);

  const unreadable: WorkspaceSyncStatus = {
    state: "blocked",
    reason: "sealed_content_unreadable",
    detail: null,
  };
  assert.equal(encryptionKeyRequired(unreadable), true);
  assert.equal(encryptionStage(state(), unreadable, null), "locked");
});

test("an unrelated blocked reason is not an encryption problem", () => {
  const blocked: WorkspaceSyncStatus = {
    state: "blocked",
    reason: "rejected_batch",
    detail: null,
  };
  assert.equal(encryptionKeyRequired(blocked), false);
  assert.equal(encryptionStage(state(), blocked, null), "off");
});

test("a device holding a key the cloud cannot use keeps the recovery code field", () => {
  const unreadable: WorkspaceSyncStatus = {
    state: "blocked",
    reason: "sealed_content_unreadable",
    detail:
      "this device holds key 1111111111111111 but the workspace is encrypted with key 0f1e2d3c4b5a6978",
  };
  const enabled = state({ enabled: true, keyId: "1111111111111111" });
  assert.equal(encryptionStage(enabled, unreadable, null), "locked");
  assert.equal(canEnableEncryption(enabled, unreadable), false);

  const keyRequired: WorkspaceSyncStatus = {
    state: "blocked",
    reason: "encryption_key_required",
    detail: null,
  };
  assert.equal(encryptionStage(enabled, keyRequired, null), "locked");
  assert.equal(encryptionStage(enabled, UP_TO_DATE, null), "on");
});
