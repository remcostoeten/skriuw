import type { RendererStore } from "@skriuw/renderer-core/store/types";

const drafts = new WeakMap<RendererStore, Map<string, string>>();
const listeners = new Set<() => void>();

/**
 * @name keepUnsavedDraft
 * @description Holds typed text that may not be saved, because the stored note
 * changed into one this build cannot read, so it can still be copied.
 *
 * @example
 * keepUnsavedDraft(store, noteId, serializeProductMarkdown(view.state.doc));
 */
export function keepUnsavedDraft(store: RendererStore, noteId: string, markdown: string): void {
  drafts.set(store, (drafts.get(store) ?? new Map<string, string>()).set(noteId, markdown));
  for (const listener of listeners) listener();
}

/**
 * @name unsavedDraft
 * @description The text kept aside for a note, or null.
 *
 * @example
 * const draft = unsavedDraft(store, noteId);
 */
export function unsavedDraft(store: RendererStore, noteId: string): string | null {
  return drafts.get(store)?.get(noteId) ?? null;
}

/**
 * @name subscribeUnsavedDrafts
 * @description Calls `listener` whenever a draft is kept aside.
 *
 * @example
 * const draft = useSyncExternalStore(subscribeUnsavedDrafts, () => unsavedDraft(store, noteId));
 */
export function subscribeUnsavedDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
