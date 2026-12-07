export type ReadyUpdate = {
  platform: "desktop" | "web";
  version?: string;
  notes?: string[];
  apply: () => Promise<void>;
};

type UpdateSnapshot = { update: ReadyUpdate; applying: boolean } | null;

/**
 * @name createUpdateState
 * @description Tracks a ready update and keeps its action exclusive until it succeeds or can be retried.
 * @example
 * const state = createUpdateState();
 * state.offer({ platform: "web", apply: async () => location.reload() });
 */
export function createUpdateState() {
  let snapshot: UpdateSnapshot = null;
  let applying: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function publish(next: UpdateSnapshot): void {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return snapshot;
    },
    offer(update: ReadyUpdate) {
      if (snapshot) return;
      publish({ update, applying: false });
    },
    withdraw() {
      if (!snapshot || applying) return;
      publish(null);
    },
    async apply() {
      if (!snapshot) return;
      if (applying) return applying;
      const { update } = snapshot;
      applying = Promise.resolve()
        .then(() => update.apply())
        .catch((error) => {
          applying = null;
          publish({ update, applying: false });
          throw error;
        });
      publish({ update, applying: true });
      return applying;
    },
  };
}

export const updateState = createUpdateState();
