import { useEffect, useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { rendersRawEditor } from "@/features/editor/editor-mode";
import { NoteEditor } from "@/features/editor/note-editor";
import { LazyRawMarkdownEditor } from "@/features/editor/raw-markdown-editor-loader";
import { usesVimMode } from "@/features/settings/settings-model";
import { ensureJournalEntry } from "../actions";
import { takeJournalWriting } from "../navigation";
import { EntryStarter } from "../templates/starter";
import { useEntry } from "../views/hooks";
import { quietButton } from "../views/parts";

type Props = {
  store: RendererStore;
  dateKey: DateKey;
  onLeave?: () => void;
};

const EDITABLE = ".ProseMirror[contenteditable=true], .cm-content[contenteditable=true]";
const OPEN_OVERLAY = ":is([role=listbox], [role=menu], [role=dialog], dialog[open]):not([hidden])";

export function EntryEditor({ store, dateKey, onLeave }: Props) {
  const { selectNoteId, noteId, wordCount } = useEntry(store, dateKey);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectRawMode = useMemo(
    () => (state: RendererState) => {
      const id = selectNoteId(state);
      return id !== null && rendersRawEditor(state, id);
    },
    [selectNoteId],
  );
  const isRawMode = useRendererSelector(store, selectRawMode);

  useEffect(() => {
    ensureJournalEntry(store, dateKey);
  }, [store, dateKey]);

  useEffect(() => {
    const editable = rootRef.current?.querySelector<HTMLElement>(EDITABLE);
    if (editable && takeJournalWriting()) editable.focus();
  }, [noteId]);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key !== "Enter" || event.target !== document.body || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const editable = rootRef.current?.querySelector<HTMLElement>(EDITABLE);
      if (!editable || editable.getClientRects().length === 0) return;
      if (document.querySelector(OPEN_OVERLAY) !== null) return;
      event.preventDefault();
      editable.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleKeyDownCapture(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof HTMLElement) || !event.target.matches(EDITABLE)) return;
    if (usesVimMode(store.getState().settings)) return;
    if (document.querySelector(OPEN_OVERLAY) !== null) return;
    if (document.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    event.stopPropagation();
    event.target.blur();
    onLeave?.();
  }

  return (
    <div
      ref={rootRef}
      data-journal-entry=""
      onKeyDownCapture={handleKeyDownCapture}
      className="relative [&_.ProseMirror]:!min-h-[var(--entry-min,16rem)] [&_.ProseMirror>h1:first-child]:!mt-0 [&_.cm-editor]:!min-h-[var(--entry-min,16rem)] [&_.raw-markdown-surface]:!min-h-[var(--entry-min,16rem)]"
    >
      {noteId === null && (
        <button
          type="button"
          className={`${quietButton} -ml-2.5`}
          onClick={() => ensureJournalEntry(store, dateKey)}
        >
          Write about this day
        </button>
      )}
      {noteId !== null &&
        (isRawMode ? (
          <LazyRawMarkdownEditor store={store} selectNoteId={selectNoteId} />
        ) : (
          <NoteEditor store={store} selectNoteId={selectNoteId} focusOnOpen={false} />
        ))}
      {noteId !== null && wordCount === 0 && (
        <div className="absolute inset-x-0 top-12">
          <EntryStarter key={noteId} store={store} noteId={noteId} dateKey={dateKey} />
        </div>
      )}
    </div>
  );
}
