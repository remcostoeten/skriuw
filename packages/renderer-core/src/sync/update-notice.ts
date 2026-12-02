import type { SyncCapabilityView } from "../contracts/workspace";

/**
 * @name syncUpdateNotice
 * @description The sentence sync settings show while this device keeps
 * changes, or part of the workspace, for a newer version of Skriuw. Null when
 * there is nothing to say.
 *
 * @example
 * syncUpdateNotice({ ...view, deferred: 3 }); // "3 changes need a newer version of Skriuw. …"
 */
export function syncUpdateNotice(view: SyncCapabilityView | null): string | null {
  if (view === null) return null;
  if (view.deferred === 1) {
    return "1 change needs a newer version of Skriuw. It is stored on this device and appears after you update.";
  }
  if (view.deferred > 1) {
    return `${view.deferred.toLocaleString("en")} changes need a newer version of Skriuw. They are stored on this device and appear after you update.`;
  }
  if (view.archiveIncomplete !== null) {
    return "Part of this workspace needs a newer version of Skriuw. It appears after you update.";
  }
  return null;
}
