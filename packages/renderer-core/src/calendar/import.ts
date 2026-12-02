import type { CalendarColor, CalendarEvent, WorkspaceOperation } from "../contracts/workspace";

const BATCH = 100;

function newEventId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/**
 * @name importOperations
 * @description The operations that put the events of a file into a new
 * calendar: the calendar, then the events in batches of at most 100, masters
 * before their overrides.
 * @example importOperations("id", "Work", events, "Europe/Amsterdam", "teal", Date.now())
 */
export function importOperations(
  calendarId: string,
  name: string,
  events: readonly CalendarEvent[],
  zone: string,
  color: CalendarColor,
  now: number,
): WorkspaceOperation[] {
  const ids = new Map(events.map((event) => [event.id, newEventId()]));
  const placed = [...events]
    .sort((left, right) => Number(left.seriesId !== null) - Number(right.seriesId !== null))
    .map((event) => ({
      ...event,
      id: ids.get(event.id) ?? newEventId(),
      seriesId: event.seriesId === null ? null : (ids.get(event.seriesId) ?? event.seriesId),
      calendarId,
    }));
  const operations: WorkspaceOperation[] = [
    {
      type: "create_calendar",
      calendar: {
        id: calendarId,
        name: name.trim().slice(0, 200) || "Imported",
        color,
        defaultZone: zone,
        defaultReminders: [10],
        createdAt: now,
        updatedAt: now,
      },
    },
  ];
  for (let index = 0; index < placed.length; index += BATCH) {
    operations.push({
      type: "import_calendar_events",
      calendarId,
      events: placed.slice(index, index + BATCH),
    });
  }
  return operations;
}
