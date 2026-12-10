export type EventMentionView = {
  label: string;
  missing: boolean;
  color: string | null;
};

export type EventMentionSuggestion = {
  mentionId: string;
  label: string;
  color: string | null;
};

export type EventMentionSource = {
  subscribe: (listener: () => void) => () => void;
  describe: (mentionId: string) => EventMentionView | null;
  open: (mentionId: string) => void;
  search: (query: string) => readonly EventMentionSuggestion[];
  preview: (text: string) => string | null;
  create: (text: string) => EventMentionSuggestion | null;
  mentioning: (kind: "tag" | "person", id: string) => readonly EventMentionSuggestion[] | null;
};

let source: EventMentionSource | null = null;

/**
 * @name provideEventMentionSource
 * @description Lets the calendar answer event mentions in notes, so the
 * editor can find, create, label and open events without importing the
 * calendar. Without a source, event mentions stay inert.
 * @example provideEventMentionSource(createEventMentionSource(store))
 */
export function provideEventMentionSource(next: EventMentionSource): void {
  source = next;
}

export function eventMentionSource(): EventMentionSource | null {
  return source;
}
