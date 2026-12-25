import { useEffect, useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { rendersRawEditor } from "@/features/editor/editor-mode";
import { NoteEditor } from "@/features/editor/note-editor";
import { LazyRawMarkdownEditor } from "@/features/editor/raw-markdown-editor-loader";
import { isNodeLocked, withUnlockedSession } from "@/features/lock/lock";
import { UnlockPane } from "@/features/lock/unlock-pane";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { usesVimMode } from "@/features/settings/settings-model";
import { ensureJournalEntry } from "../actions";
import { takeJournalWriting } from "../navigation";
import { EntryStarter } from "../templates/starter";
import { useEntry } from "../views/hooks";
import { DuplicateDays } from "./duplicate-days";
import { WriteSurface } from "./write-surface";

type Props = {
  store: RendererStore;
  dateKey: DateKey;
  onLeave?: () => void;
};

const EDITABLE = ".ProseMirror[contenteditable=true], .cm-content[contenteditable=true]";
const WRITE_SURFACE = "[data-journal-write]";
const OPEN_OVERLAY = ":is([role=listbox], [role=menu], [role=dialog], dialog[open]):not([hidden])";

function writingTarget(root: HTMLElement | null): HTMLElement | null {
  return (
    root?.querySelector<HTMLElement>(EDITABLE) ??
    root?.querySelector<HTMLElement>(WRITE_SURFACE) ??
    null
  );
}

export function EntryEditor({ store, dateKey, onLeave }: Props) {
  const { selectNoteId, noteId, wordCount, dayState } = useEntry(store, dateKey);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectRawMode = useMemo(
    () => (state: RendererState) => {
      const id = selectNoteId(state);
      return id !== null && rendersRawEditor(state, id);
    },
    [selectNoteId],
  );
  const isRawMode = useRendererSelector(store, selectRawMode);

  function startEntry(): void {
    flushSync(() => ensureJournalEntry(store, dateKey));
    rootRef.current?.querySelector<HTMLElement>(EDITABLE)?.focus();
  }

  function write(): void {
    if (isNodeLocked(store.getState(), JOURNAL_ROOT_ID)) withUnlockedSession(store, startEntry);
    else startEntry();
  }

  useEffect(() => {
    const target = writingTarget(rootRef.current);
    if (target && takeJournalWriting()) target.focus();
  }, [noteId, dateKey]);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key !== "Enter" || event.target !== document.body || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const editable = writingTarget(rootRef.current);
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
      {dayState === "unwritten" && (
        <WriteSurface dateKey={dateKey} onWrite={write} onLeave={() => onLeave?.()} />
      )}
      {noteId !== null && dayState === "sealed" && (
        <UnlockPane store={store} noteId={noteId} focusOnOpen={false} />
      )}
      {noteId !== null &&
        dayState === "open" &&
        (isRawMode ? (
          <LazyRawMarkdownEditor store={store} selectNoteId={selectNoteId} />
        ) : (
          <NoteEditor store={store} selectNoteId={selectNoteId} focusOnOpen={false} />
        ))}
      {dayState !== "sealed" && wordCount === 0 && (
        <div className="absolute inset-x-0 top-12">
          <EntryStarter key={dateKey} store={store} dateKey={dateKey} />
        </div>
      )}
      <DuplicateDays store={store} dateKey={dateKey} />
    </div>
  );
}
