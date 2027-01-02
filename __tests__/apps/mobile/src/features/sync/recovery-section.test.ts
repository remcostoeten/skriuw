import assert from "node:assert/strict";
import { createElement } from "react";
import { test } from "vitest";
import { flattenStyle, interactiveHosts, renderHosts } from "../../shell/native-host";
import { DISCARD_CONFIRMATION, type RecoveryView } from "@/features/sync/recovery";
import { RecoveryList, type RecoveryActions } from "@/features/sync/recovery-section";
import { MINIMUM_TOUCH_TARGET } from "@/shell/metrics";

type Loaded = Extract<RecoveryView, { kind: "loaded" }>;

function loaded(overrides: Partial<Loaded> = {}): Loaded {
  return {
    kind: "loaded",
    blocked: [
      {
        blockedId: "blocked-1",
        label: "Edit note · Groceries",
        cause: "The cloud refused this change.",
        retryable: true,
        blockedAt: 1_700_000_000_000,
      },
      {
        blockedId: "blocked-2",
        label: "Attach image · note-2",
        cause: "This change is too large to sync, so it can only be discarded.",
        retryable: false,
        blockedAt: 1_700_000_000_001,
      },
    ],
    discarded: [],
    busyId: null,
    confirmingDiscardId: null,
    ...overrides,
  };
}

function render(view: RecoveryView, calls: string[] = []) {
  const actions: RecoveryActions = {
    refresh: async () => {
      calls.push("refresh");
    },
    retry: async (blockedId) => {
      calls.push(`retry:${blockedId}`);
    },
    askToDiscard: (blockedId) => {
      calls.push(`ask:${blockedId}`);
    },
    cancelDiscard: () => {
      calls.push("cancel");
    },
    confirmDiscard: async (blockedId) => {
      calls.push(`confirm:${blockedId}`);
    },
  };
  return renderHosts(createElement(RecoveryList, { view, actions }));
}

function labels(view: RecoveryView): unknown[] {
  return interactiveHosts(render(view)).map((control) => control.props.accessibilityLabel);
}

function press(view: RecoveryView, label: string): string[] {
  const calls: string[] = [];
  const control = interactiveHosts(render(view, calls)).find(
    (node) => node.props.accessibilityLabel === label,
  );
  assert.ok(control, `no control labelled ${label}`);
  (control.props.onPress as () => void)();
  return calls;
}

test("nothing is rendered while there is nothing to recover", () => {
  assert.deepEqual(render({ kind: "loading" }), []);
  assert.deepEqual(render(loaded({ blocked: [] })), []);
});

test("each blocked change offers only the actions that can work, by name", () => {
  assert.deepEqual(labels(loaded()), [
    "Retry Edit note · Groceries",
    "Discard Edit note · Groceries",
    "Discard Attach image · note-2",
  ]);
  assert.deepEqual(press(loaded(), "Retry Edit note · Groceries"), ["retry:blocked-1"]);
  assert.deepEqual(press(loaded(), "Discard Edit note · Groceries"), ["ask:blocked-1"]);
});

test("discarding asks for confirmation in place before it runs", () => {
  const view = loaded({ confirmingDiscardId: "blocked-1" });

  assert.ok(render(view).some((node) => node.props.children === DISCARD_CONFIRMATION));
  assert.deepEqual(press(view, "Keep Edit note · Groceries"), ["cancel"]);
  assert.deepEqual(press(view, "Discard Edit note · Groceries permanently"), ["confirm:blocked-1"]);
});

test("every control waits while one change is being resolved", () => {
  for (const control of interactiveHosts(render(loaded({ busyId: "blocked-1" })))) {
    assert.equal(control.props.disabled, true);
  }
});

test("a read that failed can be tried again", () => {
  const view: RecoveryView = { kind: "failed", message: "The blocked changes could not be read." };

  assert.deepEqual(press(view, "Read the blocked changes again"), ["refresh"]);
});

test("every recovery control is at least 44 pt tall", () => {
  for (const control of interactiveHosts(render(loaded()))) {
    assert.ok(Number(flattenStyle(control.props.style).minHeight) >= MINIMUM_TOUCH_TARGET);
  }
});
