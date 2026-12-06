import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import {
  DEFAULT_CALENDAR_ID,
  createEventOperations,
  deleteEventOperations,
  deleteOneDateOperations,
  draftFromOccurrence,
  newEventRangeDraft,
  updateAllDatesOperations,
  updateEventOperations,
  updateOneDateOperations,
  validateDraft,
  type EventDraft,
  type EventRepeat,
} from "@skriuw/renderer-core/calendar/editing";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  googleDelete,
  googleSave,
  type GoogleCalendarWrite,
} from "@skriuw/renderer-core/calendar/google-writes";
import { googleCalendarWrite } from "@/platform/runtime/commands";
import { CloseIcon } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Select } from "@/shared/ui/select";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { loadEventDetail, type LoadedEventDetail } from "./event-actions";
import type { PanelTarget } from "./panel-controller";
import { calendarRanges, deviceZone, useRangeCalendars } from "./ranges";

export type { PanelTarget } from "./panel-controller";

type Props = {
  store: RendererStore;
  target: PanelTarget;
  onClose: () => void;
};

const REPEATS: { value: EventRepeat; label: string }[] = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "yearly", label: "Every year" },
];

const REMINDERS: { value: string; label: string }[] = [
  { value: "default", label: "Calendar default" },
  { value: "none", label: "No reminder" },
  { value: "0", label: "At the start" },
  { value: "5", label: "5 minutes before" },
  { value: "10", label: "10 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
];

function reminderValue(reminders: number[] | null): string {
  if (reminders === null) return "default";
  const first = reminders[0];
  return first === undefined ? "none" : String(first);
}

function remindersOf(value: string): number[] | null {
  if (value === "default") return null;
  if (value === "none") return [];
  return [Number(value)];
}

const field =
  "h-8 w-full min-w-0 rounded-md border border-border bg-transparent px-2 text-[13px] text-foreground outline-none focus-visible:border-foreground/50";

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
      {label}
      {children}
    </label>
  );
}

export function EventPanel({ store, target, onClose }: Props) {
  const calendars = useRangeCalendars();
  const zone = useMemo(() => deviceZone(), []);
  const titleRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const [loaded, setLoaded] = useState<LoadedEventDetail | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(() => {
    if (target.kind !== "new") return null;
    const preferred =
      target.calendarId &&
      calendars.some(
        (calendar) => calendar.id === target.calendarId && calendar.access !== "reader",
      )
        ? target.calendarId
        : (calendars.find((calendar) => calendar.access !== "reader")?.id ?? DEFAULT_CALENDAR_ID);
    return newEventRangeDraft(target, preferred, zone);
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const occurrence = target.kind === "occurrence" ? target.occurrence : null;
  const recurring = occurrence !== null && occurrence.seriesId !== null;

  useEffect(() => {
    if (occurrence === null) return;
    let live = true;
    void loadEventDetail(occurrence).then(
      (result) => {
        if (!live) return;
        setLoaded(result);
        setDraft(
          draftFromOccurrence(
            occurrence,
            result.master,
            zone,
            result.current?.details.description ?? result.master?.details.description ?? "",
          ),
        );
      },
      (failure: unknown) => {
        if (live) setError(String(failure));
      },
    );
    return () => {
      live = false;
    };
  }, [occurrence, zone]);

  useEffect(() => {
    if (draft !== null) titleRef.current?.focus();
  }, [draft === null]);

  function update(change: Partial<EventDraft>): void {
    setDraft((current) => (current ? { ...current, ...change } : current));
    setError(null);
  }

  const shownCalendarId = occurrence?.calendarId ?? draft?.calendarId ?? "";
  const google = calendars.find((calendar) => calendar.id === shownCalendarId)?.kind === "google";
  const readOnly = occurrence !== null && !occurrence.editable;

  async function run(
    operations: WorkspaceOperation[] | GoogleCalendarWrite,
    message: string,
  ): Promise<void> {
    if (Array.isArray(operations) && operations.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      if (Array.isArray(operations)) await commitOperations(store, operations);
      else await googleCalendarWrite(operations);
      onClose();
    } catch (failure) {
      showToast({ message: `${message}: ${String(failure)}` });
    } finally {
      setSaving(false);
      calendarRanges.invalidate();
    }
  }

  function save(scope: "one" | "all"): void {
    if (draft === null) return;
    const problem = validateDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    const now = Date.now();
    if (target.kind === "new") {
      void run(
        google
          ? googleSave(draft, null, scope)
          : createEventOperations(draft, calendars, newId(), now),
        "The event was not saved",
      );
      return;
    }
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null) return;
    if (google) {
      void run(googleSave(draft, { master, current, occurrence }, scope), "Google did not save it");
    } else if (!recurring) {
      void run(updateEventOperations(master, draft, now), "The event was not saved");
    } else if (scope === "one") {
      void run(
        updateOneDateOperations(master, current, occurrence, draft, newId(), now),
        "The date was not saved",
      );
    } else {
      const operations = updateAllDatesOperations(master, occurrence, draft, now);
      if (current !== null && current.id !== master.id) {
        operations.push(...updateEventOperations(current, draft, now, true));
      }
      void run(operations, "The series was not saved");
    }
  }

  function remove(scope: "one" | "all"): void {
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null) return;
    const now = Date.now();
    if (google) {
      void run(googleDelete({ master, current, occurrence }, scope), "Google did not delete it");
    } else if (recurring && scope === "one") {
      void run(
        deleteOneDateOperations(master, current, occurrence, newId(), now),
        "The date was not deleted",
      );
    } else {
      void run(deleteEventOperations(master.id, now), "The event was not deleted");
    }
  }

  const writable = calendars.filter((calendar) => calendar.access !== "reader");
  const calendarOptions =
    writable.length === 0
      ? [{ value: DEFAULT_CALENDAR_ID, label: "Calendar" }]
      : writable.map((calendar) => ({
          value: calendar.id,
          label: calendar.kind === "google" ? `${calendar.name} (Google)` : calendar.name,
        }));
  const oneDateOnly = recurring && loaded?.current?.seriesId != null;

  return (
    <aside
      aria-label={target.kind === "new" ? "New event" : "Event"}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        } else if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !saving &&
          !readOnly
        ) {
          event.preventDefault();
          event.stopPropagation();
          save(oneDateOnly ? "one" : "all");
        }
      }}
      className="flex w-[19rem] shrink-0 flex-col border-l border-border bg-theme-editor max-[899px]:absolute max-[899px]:inset-0 max-[899px]:z-30 max-[899px]:w-auto max-[899px]:border-l-0"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="text-[13px] font-[560] text-foreground">
          {target.kind === "new" ? "New event" : recurring ? "Repeating event" : "Event"}
        </span>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground pointer-coarse:size-10"
        >
          <CloseIcon className="size-3.5" />
        </button>
      </div>
      {draft === null ? (
        <div className="p-3 text-[12.5px] text-theme-secondary">{error ?? "Loading…"}</div>
      ) : (
        <form
          id={formId}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            save(oneDateOnly ? "one" : "all");
          }}
        >
          <input
            ref={titleRef}
            aria-label="Title"
            placeholder="Title"
            value={draft.title}
            onChange={(event) => update({ title: event.target.value })}
            className={cn(field, "h-9 text-[15px] font-[560] pointer-coarse:h-11")}
          />
          <label className="flex min-h-8 items-center gap-2 text-[12.5px] text-foreground pointer-coarse:min-h-10">
            <Checkbox
              checked={draft.allDay}
              disabled={recurring && oneDateOnly}
              onChange={(event) => update({ allDay: event.target.checked })}
            />
            All day
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 max-[380px]:grid-cols-1">
            <Row label="Starts">
              <input
                type="date"
                value={draft.startDay}
                onChange={(event) => {
                  const startDay = event.target.value;
                  if (!startDay) return;
                  const span = Date.parse(draft.endDay) - Date.parse(draft.startDay);
                  const endDay = new Date(Date.parse(startDay) + span).toISOString().slice(0, 10);
                  update({ startDay, endDay });
                }}
                className={cn(field, "pointer-coarse:h-10")}
              />
            </Row>
            {draft.allDay ? null : (
              <Row label="At">
                <input
                  type="time"
                  value={draft.startTime}
                  onChange={(event) => update({ startTime: event.target.value })}
                  className={cn(field, "w-[7.5rem] max-[380px]:w-full pointer-coarse:h-10")}
                />
              </Row>
            )}
            <Row label="Ends">
              <input
                type="date"
                value={draft.endDay}
                onChange={(event) => update({ endDay: event.target.value || draft.endDay })}
                className={cn(field, "pointer-coarse:h-10")}
              />
            </Row>
            {draft.allDay ? null : (
              <Row label="At">
                <input
                  type="time"
                  value={draft.endTime}
                  onChange={(event) => update({ endTime: event.target.value })}
                  className={cn(field, "w-[7.5rem] max-[380px]:w-full pointer-coarse:h-10")}
                />
              </Row>
            )}
          </div>
          {oneDateOnly ? null : (
            <Row label="Repeat">
              <Select
                label="Repeat"
                value={draft.repeat}
                options={
                  draft.repeat === "custom"
                    ? [...REPEATS, { value: "custom" as const, label: "Custom rule" }]
                    : REPEATS
                }
                onChange={(repeat) => update({ repeat })}
                triggerClassName="w-full"
              />
            </Row>
          )}
          {target.kind === "occurrence" && (google || occurrence?.seriesId != null) ? null : (
            <Row label="Calendar">
              <Select
                label="Calendar"
                value={draft.calendarId}
                options={calendarOptions}
                onChange={(calendarId) => update({ calendarId })}
                triggerClassName="w-full"
              />
            </Row>
          )}
          <Row label="Reminder">
            <Select
              label="Reminder"
              value={reminderValue(draft.reminders)}
              options={
                REMINDERS.some((option) => option.value === reminderValue(draft.reminders))
                  ? REMINDERS
                  : [
                      ...REMINDERS,
                      {
                        value: reminderValue(draft.reminders),
                        label: `${reminderValue(draft.reminders)} minutes before`,
                      },
                    ]
              }
              onChange={(value) => update({ reminders: remindersOf(value) })}
              triggerClassName="w-full"
            />
          </Row>
          <Row label="Location">
            <input
              value={draft.location}
              onChange={(event) => update({ location: event.target.value })}
              className={field}
            />
          </Row>
          <Row label="Notes">
            <textarea
              value={draft.description}
              rows={4}
              onChange={(event) => update({ description: event.target.value })}
              className={cn(field, "h-auto resize-y py-1.5")}
            />
          </Row>
          {error ? <p className="m-0 text-[12px] text-destructive">{error}</p> : null}
          {readOnly ? (
            <p className="m-0 text-[12px] text-theme-secondary">This calendar is read-only.</p>
          ) : null}
        </form>
      )}
      {draft === null ? null : (
        <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3 pb-[max(0.75rem,var(--safe-bottom))]">
          <div className={cn("flex flex-wrap gap-2", readOnly && "hidden")}>
            {recurring && !oneDateOnly ? (
              <>
                <Button variant="primary" disabled={saving} onClick={() => save("one")}>
                  Save this date
                </Button>
                <Button disabled={saving} onClick={() => save("all")}>
                  Save all dates
                </Button>
              </>
            ) : (
              <Button type="submit" form={formId} variant="primary" disabled={saving}>
                Save
              </Button>
            )}
          </div>
          {target.kind === "occurrence" && !readOnly ? (
            <div className="flex flex-wrap gap-2">
              {recurring ? (
                <>
                  <Button variant="danger" disabled={saving} onClick={() => remove("one")}>
                    Delete this date
                  </Button>
                  <Button variant="danger" disabled={saving} onClick={() => remove("all")}>
                    Delete all dates
                  </Button>
                </>
              ) : (
                <Button variant="danger" disabled={saving} onClick={() => remove("all")}>
                  Delete
                </Button>
              )}
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
}
