export const JOURNAL_VIEW_MODES = ["page", "stream", "month"] as const;

export type JournalViewMode = (typeof JOURNAL_VIEW_MODES)[number];

const STORAGE_KEY = "skriuw.journal-view";
const listeners = new Set<() => void>();
let mode: JournalViewMode | null = null;

function readStoredMode(): JournalViewMode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return JOURNAL_VIEW_MODES.find((candidate) => candidate === stored) ?? "page";
  } catch {
    return "page";
  }
}

/**
 * @name journalViewMode
 * @description The journal view last chosen on this device. Falls back to the
 * page when nothing is stored or storage is unavailable.
 *
 * @example
 * const mode = useSyncExternalStore(subscribeJournalViewMode, journalViewMode);
 */
export function journalViewMode(): JournalViewMode {
  mode ??= readStoredMode();
  return mode;
}

/**
 * @name setJournalViewMode
 * @description Switches the journal to a view and remembers it on this device.
 *
 * @example
 * setJournalViewMode("stream");
 */
export function setJournalViewMode(next: JournalViewMode): void {
  if (journalViewMode() === next) return;
  mode = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch (error) {
    console.error("journal view could not be remembered", error);
  }
  for (const listener of listeners) listener();
}

/**
 * @name nextJournalViewMode
 * @description The view after the given one, wrapping from the last to the first.
 *
 * @example
 * setJournalViewMode(nextJournalViewMode(journalViewMode()));
 */
export function nextJournalViewMode(current: JournalViewMode): JournalViewMode {
  const index = JOURNAL_VIEW_MODES.indexOf(current);
  return JOURNAL_VIEW_MODES[(index + 1) % JOURNAL_VIEW_MODES.length] ?? "page";
}

/**
 * @name subscribeJournalViewMode
 * @description Calls a listener whenever the journal view changes. Returns the
 * function that removes it.
 *
 * @example
 * const unsubscribe = subscribeJournalViewMode(render);
 */
export function subscribeJournalViewMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
