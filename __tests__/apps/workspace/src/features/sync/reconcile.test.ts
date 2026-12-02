import assert from "node:assert/strict";
import { test } from "vitest";
import type { WorkspaceDelta, WorkspaceSnapshot } from "@skriuw/renderer-core/contracts/workspace";
import { createSyncReconciler } from "@/features/sync/reconcile";
import { createCommitGate } from "@skriuw/renderer-core/store/commit-gate";
import type { RendererStore } from "@skriuw/renderer-core/store/types";

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function fakeStore(log: string[]): RendererStore {
  return {
    replaceFromSnapshot: () => {
      log.push("replace");
      return true;
    },
    applyRemoteDocuments: (delta: WorkspaceDelta) => {
      log.push(`apply:${delta.documents.map((document) => document.noteId).join(",")}`);
      return true;
    },
  } as unknown as RendererStore;
}

const emptySnapshot = {} as WorkspaceSnapshot;

function deltaFor(noteIds: readonly string[]): WorkspaceDelta {
  return {
    documents: noteIds.map((noteId) => ({
      noteId,
      documentJson: null,
      markdown: "",
      revision: 1,
      wordCount: 0,
    })),
    nodes: [],
  };
}

test("document-only changes read a delta; structural or full changes read the snapshot", async () => {
  const log: string[] = [];
  const reads: string[] = [];
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => {
      reads.push("bootstrap");
      return emptySnapshot;
    },
    readDelta: async (noteIds) => {
      reads.push(`delta:${noteIds.join(",")}`);
      return deltaFor(noteIds);
    },
    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: ["n1"], structureChanged: false, full: false });
  await reconciler.settled();
  reconciler.report({ noteIds: ["n2"], structureChanged: true, full: false });
  await reconciler.settled();
  reconciler.report({ noteIds: [], structureChanged: false, full: true });
  await reconciler.settled();
  assert.deepEqual(reads, ["delta:n1", "bootstrap", "bootstrap"]);
  assert.deepEqual(log, ["apply:n1", "replace", "replace"]);
});

test("reports arriving during a reconcile coalesce into exactly one rerun", async () => {
  const log: string[] = [];
  const reads: string[] = [];
  const firstRead = deferred<WorkspaceDelta>();
  let pendingRead: typeof firstRead | null = firstRead;
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => emptySnapshot,
    readDelta: async (noteIds) => {
      reads.push(`delta:${[...noteIds].sort().join(",")}`);
      if (pendingRead) {
        const wait = pendingRead;
        pendingRead = null;
        return wait.promise;
      }
      return deltaFor(noteIds);
    },
    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
  await Promise.resolve();
  reconciler.report({ noteIds: ["b"], structureChanged: false, full: false });
  reconciler.report({ noteIds: ["c"], structureChanged: false, full: false });
  firstRead.resolve(deltaFor(["a"]));
  await reconciler.settled();
  assert.deepEqual(reads, ["delta:a", "delta:b,c"]);
  assert.deepEqual(log, ["apply:a", "apply:b,c"]);
});

test("a local commit landing during the read schedules one more pass", async () => {
  const log: string[] = [];
  const gate = createCommitGate();
  let bootstraps = 0;
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate,
    bootstrap: async () => {
      bootstraps += 1;
      if (bootstraps === 1) gate.noteLocalCommit();
      return emptySnapshot;
    },
    readDelta: async (noteIds) => deltaFor(noteIds),

    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: [], structureChanged: true, full: false });
  await reconciler.settled();
  assert.equal(bootstraps, 2);
  assert.deepEqual(log, ["replace", "replace"]);
});

test("the reconcile holds the commit gate while it reads and applies", async () => {
  const log: string[] = [];
  const gate = createCommitGate();
  const read = deferred<WorkspaceSnapshot>();
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate,
    bootstrap: () => read.promise,
    readDelta: async (noteIds) => deltaFor(noteIds),

    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: [], structureChanged: false, full: true });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(gate.held(), true);
  const commit = gate.enterCommit(async () => {
    log.push("commit");
  });
  read.resolve(emptySnapshot);
  await reconciler.settled();
  await commit;
  assert.deepEqual(log, ["replace", "commit"]);
  assert.equal(gate.held(), false);
});

test("a failed read is reported and does not wedge later reconciles", async () => {
  const log: string[] = [];
  const errors: unknown[] = [];
  let fail = true;
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => emptySnapshot,
    readDelta: async (noteIds) => {
      if (fail) throw new Error("storage busy");
      return deltaFor(noteIds);
    },
    onError: (error) => errors.push(error),
    retryDelaysMs: [],
  });
  reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
  await reconciler.settled();
  fail = false;
  reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
  await reconciler.settled();
  assert.equal(errors.length, 1);
  assert.deepEqual(log, ["apply:a"]);
});

test("failed reads recover without another sync event", async () => {
  const log: string[] = [];
  let reads = 0;
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => emptySnapshot,
    readDelta: async (ids) => {
      if (++reads < 3) throw new Error("storage busy");
      return deltaFor(ids);
    },
    onError: () => undefined,
    retryDelaysMs: [0, 0],
  });
  reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
  await reconciler.settled();
  assert.equal(reads, 3);
  assert.deepEqual(log, ["apply:a"]);
});

test("exhaustion retains failed IDs for manual retry with later changes", async () => {
  const log: string[] = [];
  let fail = true;
  let notices = 0;
  const reconciler = createSyncReconciler({
    store: fakeStore(log),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => emptySnapshot,
    readDelta: async (ids) => {
      if (fail) throw new Error("storage busy");
      return deltaFor(ids);
    },
    onError: () => undefined,
    retryDelaysMs: [],
    onRecoveryNeeded: () => {
      notices += 1;
    },
  });
  reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
  await reconciler.settled();
  assert.equal(notices, 1);
  fail = false;
  reconciler.retry();
  reconciler.report({ noteIds: ["b"], structureChanged: false, full: false });
  await reconciler.settled();
  assert.deepEqual(log, ["apply:a", "apply:b"]);
});

test("disposal cancels retry backoff and rejects late read application", async () => {
  for (const delayedRead of [false, true]) {
    const log: string[] = [];
    const read = deferred<WorkspaceDelta>();
    let started = false;
    const reconciler = createSyncReconciler({
      store: fakeStore(log),
      gate: createCommitGate(),
      readCapability: () => Promise.reject(new Error("capability is not read here")),
      bootstrap: async () => emptySnapshot,
      readDelta: async () => {
        started = true;
        if (!delayedRead) throw new Error("storage busy");
        return read.promise;
      },
      onError: () => undefined,
      retryDelaysMs: [60_000],
    });
    reconciler.report({ noteIds: ["a"], structureChanged: false, full: false });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(started, true);
    reconciler.dispose();
    read.resolve(deltaFor(["a"]));
    reconciler.report({ noteIds: ["b"], structureChanged: false, full: false });
    await reconciler.settled();
    assert.deepEqual(log, []);
  }
});

test("repeated refresh failures release the gate for delayed local saves", async () => {
  for (let round = 0; round < 30; round += 1) {
    const gate = createCommitGate();
    const log: string[] = [];
    let reads = 0;
    const ack = deferred<void>();
    const save = gate.enterCommit(async () => {
      await ack.promise;
      log.push("saved");
    });
    const reconciler = createSyncReconciler({
      store: fakeStore(log),
      gate,
      bootstrap: async () => emptySnapshot,
      readDelta: async (ids) => {
        if (++reads === 1) throw new Error("storage busy");
        return deltaFor(ids);
      },
      onError: () => undefined,
      retryDelaysMs: [0],
    });
    reconciler.report({ noteIds: ["remote"], structureChanged: false, full: false });
    assert.deepEqual(log, []);
    ack.resolve();
    await save;
    await reconciler.settled();
    assert.deepEqual(log, ["saved", "apply:remote"]);
    assert.equal(gate.held(), false);
  }
});

test("a capability change reads the capability view and nothing else", async () => {
  const log: string[] = [];
  const views: string[] = [];
  const store = fakeStore(log);
  const reconciler = createSyncReconciler({
    store: {
      ...store,
      setSyncCapability: (view) => {
        views.push(`deferred:${view.deferred}`);
        return true;
      },
    },
    gate: createCommitGate(),
    readCapability: async () => ({
      viewVersion: 1,
      ownCapability: 1,
      lowestPeerCapability: null,
      peerCapabilityAt: null,
      pauseAcceptedAt: null,
      deferred: 2,
      archiveIncomplete: null,
      newOperations: "locked_unknown",
    }),
    bootstrap: async () => assert.fail("no snapshot read"),
    readDelta: async () => assert.fail("no delta read"),
    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: [], structureChanged: false, full: false, capabilityChanged: true });
  await reconciler.settled();
  assert.deepEqual(views, ["deferred:2"]);
  assert.deepEqual(log, []);
});

test("a remote calendar change reads calendar ranges and never the snapshot", async () => {
  const reads: string[] = [];
  const reconciler = createSyncReconciler({
    store: fakeStore([]),
    gate: createCommitGate(),
    readCapability: () => Promise.reject(new Error("capability is not read here")),
    bootstrap: async () => {
      reads.push("bootstrap");
      return emptySnapshot;
    },
    readDelta: async (noteIds) => {
      reads.push(`delta:${noteIds.join(",")}`);
      return deltaFor(noteIds);
    },
    onCalendarChanged: () => reads.push("calendar"),
    onError: (error) => assert.fail(String(error)),
  });
  reconciler.report({ noteIds: [], structureChanged: false, full: false, calendarChanged: true });
  await reconciler.settled();
  reconciler.report({
    noteIds: ["a"],
    structureChanged: false,
    full: false,
    calendarChanged: true,
  });
  await reconciler.settled();
  assert.deepEqual(reads, ["calendar", "delta:a", "calendar"]);
  reconciler.dispose();
});
