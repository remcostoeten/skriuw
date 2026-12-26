import type { SyncCapabilityView } from "../contracts/workspace";

export type SyncUpdateLabels = {
  deferred: (count: number) => string;
  archiveIncomplete: () => string;
};

const ENGLISH_LABELS: SyncUpdateLabels = {
  deferred: (count) =>
    count === 1
      ? "1 change needs a newer version of Skriuw. It is stored on this device and appears after you update."
      : `${count.toLocaleString("en")} changes need a newer version of Skriuw. They are stored on this device and appear after you update.`,
  archiveIncomplete: () =>
    "Part of this workspace needs a newer version of Skriuw. It appears after you update.",
};

/**
 * @name syncUpdateNotice
 * @description The sentence sync settings show while this device keeps
 * changes, or part of the workspace, for a newer version of Skriuw. Null when
 * there is nothing to say.
 *
 * @example
 * syncUpdateNotice({ ...view, deferred: 3 }); // "3 changes need a newer version of Skriuw. …"
 */
export function syncUpdateNotice(
  view: SyncCapabilityView | null,
  labels: SyncUpdateLabels = ENGLISH_LABELS,
): string | null {
  if (view === null) return null;
  if (view.deferred > 0) return labels.deferred(view.deferred);
  if (view.archiveIncomplete !== null) return labels.archiveIncomplete();
  return null;
}
