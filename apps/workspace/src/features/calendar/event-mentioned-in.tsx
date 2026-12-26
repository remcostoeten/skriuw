import { useCallback } from "react";
import { journalEntryDateKey } from "@skriuw/renderer-core/journal/days";
import type { EventMention } from "@skriuw/renderer-core/references/calendar-mentions";
import { eventMentionSources } from "@skriuw/renderer-core/references/calendar-references";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { longDate } from "@/features/journal/text";
import { activateReference } from "@/features/references/shell";
import { CalendarIcon, FileTextIcon } from "@/shared/icons/static";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

type Source = { id: string; label: string; day: string | null };

function sourcesOf(state: RendererState, mention: EventMention): Source[] {
  return eventMentionSources(state.calendarReferences, mention)
    .flatMap((id): Source[] => {
      const node = state.nodes.get(id);
      if (!node) return [];
      const day = journalEntryDateKey(state, id);
      return [{ id, label: day ? longDate(day) : node.title || t("calendar.untitled"), day }];
    })
    .sort((left, right) => left.label.localeCompare(right.label));
}

function sameSources(left: Source[], right: Source[]): boolean {
  return (
    left.length === right.length &&
    left.every((source, index) => {
      const other = right[index];
      return other?.id === source.id && other.label === source.label;
    })
  );
}

/**
 * @name EventMentionedIn
 * @description The notes and journal days that mention an event, each one
 * opening where it is written. Renders nothing when none do.
 * @example <EventMentionedIn store={store} mention={{ eventId: "dentist", on: null }} />
 */
export function EventMentionedIn({
  store,
  mention,
}: {
  store: RendererStore;
  mention: EventMention;
}) {
  const t = useT();
  const { eventId, on } = mention;
  const select = useCallback(
    (state: RendererState) => sourcesOf(state, { eventId, on }),
    [eventId, on, t],
  );
  const sources = useRendererSelector(store, select, sameSources);
  if (sources.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="pl-[26px] text-[11.5px] text-theme-secondary">
        {t("calendar.mentionedIn")}
      </span>
      <ul className="m-0 flex list-none flex-col p-0">
        {sources.map((source) => (
          <li key={source.id}>
            <button
              type="button"
              onClick={() =>
                source.day === null
                  ? activateReference(store, "note", source.id)
                  : activateReference(store, "day", source.day)
              }
              className="flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-0 text-left text-[13px] text-foreground transition-colors duration-75 hover:bg-theme-hover focus-visible:bg-theme-hover"
            >
              <span className="flex w-4 shrink-0 items-center justify-center text-theme-secondary">
                {source.day === null ? <FileTextIcon size={13} /> : <CalendarIcon size={13} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{source.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
