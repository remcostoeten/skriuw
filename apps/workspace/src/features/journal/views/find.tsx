import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { resolveJournalDateExpression } from "@skriuw/renderer-core/journal/date-expressions";
import { todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useT } from "@/shared/i18n/use-t";
import { SearchIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { onJournalSearchFocus } from "../navigation";
import { tagIdsMatchingQuery } from "../tags/projection";

import { useEntries } from "./hooks";

export function useFind(store: RendererStore, context: DateKey) {
  const { entries, tags } = useEntries(store);
  const [query, setQuery] = useState("");
  const text = useDeferredValue(query).trim().toLowerCase();
  const matches = useMemo(() => {
    if (text.length === 0) return entries;
    const { documents } = store.getState();
    const tagIds = tagIdsMatchingQuery(tags, text.replace(/^#/, ""));
    return entries.filter(
      (entry) =>
        entry.title.toLowerCase().includes(text) ||
        (documents.get(entry.noteId)?.markdown ?? "").toLowerCase().includes(text) ||
        entry.tagIds.some((id) => tagIds.has(id)),
    );
  }, [entries, store, tags, text]);
  const typed = query.trim().toLowerCase();
  const resolution =
    typed.length === 0 ? null : resolveJournalDateExpression(typed, context, todayKey());
  const day = resolution?.ok ? resolution.key : null;
  return { query, setQuery, text, matches, day };
}

type Props = {
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  onDown?: () => void;
  onLeave?: () => void;
  autoFocus?: boolean;
  hint: string;
  className?: string;
};

export function FindField({
  value,
  onChange,
  onEnter,
  onDown,
  onLeave,
  autoFocus,
  hint,
  className,
}: Props) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const hintId = useId();
  useEffect(
    () =>
      onJournalSearchFocus(() => {
        ref.current?.focus();
        ref.current?.select();
      }),
    [],
  );

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (value.length > 0) onChange("");
      else if (onLeave) onLeave();
      else event.currentTarget.blur();
    } else if (event.key === "Enter") {
      event.preventDefault();
      onEnter();
    } else if (event.key === "ArrowDown" && onDown) {
      event.preventDefault();
      onDown();
    }
  }

  return (
    <label
      className={cn(
        "flex h-8 min-w-0 items-center gap-2 rounded-md px-2.5 text-theme-dim transition-colors duration-150 focus-within:bg-theme-hover focus-within:text-theme-secondary hover:bg-theme-hover pointer-coarse:h-11",
        className,
      )}
    >
      <SearchIcon size={14} className="shrink-0" aria-hidden="true" />
      <span className="sr-only">{t("journal.findEntryOrDate")}</span>
      <input
        ref={ref}
        type="text"
        autoFocus={autoFocus}
        value={value}
        aria-describedby={hintId}
        placeholder={t("journal.findPlaceholder")}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-foreground outline-none placeholder:text-theme-dim"
      />
      <span id={hintId} role="status" className="sr-only">
        {hint}
      </span>
    </label>
  );
}
