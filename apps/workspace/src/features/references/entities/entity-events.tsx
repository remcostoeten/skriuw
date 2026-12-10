import { useCallback, useSyncExternalStore } from "react";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { CalendarIcon } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { activateReference } from "../navigation/navigate";
import { eventMentionSource, type EventMentionSuggestion } from "../references/event-source";
import type { EntityKind } from "./manager-model";

function noSubscription(): () => void {
  return () => undefined;
}

function selectTags(state: RendererState): RendererState["tags"] {
  return state.tags;
}

function selectPeople(state: RendererState): RendererState["people"] {
  return state.people;
}

/**
 * @name useEntityEvents
 * @description The calendar events whose title, location or notes name a tag
 * or person, a year around today. Null while the calendar loads, or when the
 * calendar does not answer.
 * @example const events = useEntityEvents(store, "tag", "tag-work")
 */
export function useEntityEvents(
  store: RendererStore,
  kind: EntityKind,
  id: string,
): readonly EventMentionSuggestion[] | null {
  useRendererSelector(store, selectTags);
  useRendererSelector(store, selectPeople);
  const source = eventMentionSource();
  const snapshot = useCallback(() => source?.mentioning(kind, id) ?? null, [source, kind, id]);
  return useSyncExternalStore(source?.subscribe ?? noSubscription, snapshot, snapshot);
}

/**
 * @name EntityEventList
 * @description Rows of events that each open the event in the calendar.
 * @example <EntityEventList store={store} events={events} />
 */
export function EntityEventList({
  store,
  events,
  rowClassName,
}: {
  store: RendererStore;
  events: readonly EventMentionSuggestion[];
  rowClassName: string;
}) {
  return (
    <ul className="grid gap-px">
      {events.map((event) => (
        <li key={event.mentionId}>
          <button
            type="button"
            className={cn("flex w-full min-w-0 items-center gap-2", rowClassName)}
            onClick={() => activateReference(store, "event", event.mentionId)}
          >
            <CalendarIcon
              size={13}
              className="shrink-0 text-theme-dim"
              style={event.color ? { color: event.color } : undefined}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate text-[13px] font-[560] text-foreground">
              {event.label}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
