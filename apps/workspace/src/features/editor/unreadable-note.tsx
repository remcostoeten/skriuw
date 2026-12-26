import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useMemo, useSyncExternalStore } from "react";
import { subscribeUnsavedDrafts, unsavedDraft } from "./document/unsaved-drafts";

type Props = {
  store: RendererStore;
  noteId: string;
};

const SOURCE = "m-0 select-text whitespace-pre-wrap break-words font-mono text-[13px]";

export function UnreadableNote({ store, noteId }: Props) {
  const selectMarkdown = useMemo(
    () => (state: RendererState) => state.documents.get(noteId)?.markdown ?? "",
    [noteId],
  );
  const markdown = useRendererSelector(store, selectMarkdown);
  const draft = useSyncExternalStore(subscribeUnsavedDrafts, () => unsavedDraft(store, noteId));

  return (
    <section aria-label="Read-only note" className="flex flex-col gap-4 pb-16">
      <p
        role="status"
        className="m-0 rounded-[var(--radius)] border border-border bg-popover px-3 py-2 text-[13px]"
      >
        This note is read-only. It holds content this version of Skriuw cannot read, usually because
        a newer version wrote it. Nothing here is saved over it. Update Skriuw to edit it.
      </p>
      <pre className={SOURCE}>{markdown}</pre>
      {draft !== null && (
        <>
          <p role="alert" className="m-0 text-[13px] text-theme-secondary">
            The note changed while you were typing. Your unsaved text is below and is gone when
            Skriuw closes, so copy it now.
          </p>
          <pre className={SOURCE}>{draft}</pre>
        </>
      )}
    </section>
  );
}
