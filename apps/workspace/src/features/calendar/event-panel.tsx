import { calendarDefaultId } from "@/features/settings/settings-model";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_CALENDAR_ID,
  createEventOperations,
  deleteEventOperations,
  deleteOneDateOperations,
  draftFromOccurrence,
  followingTail,
  isFirstDate,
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
import {
  calendarMoveSteps,
  movesInPlace,
  type CalendarWriteStep,
  type SplitCalendarSeries,
} from "@skriuw/renderer-core/calendar/transfer";
import type {
  CalendarEvent,
  CalendarEventLink,
  EventOccurrence,
} from "@skriuw/renderer-core/contracts/workspace";
import { planCalendarSplit } from "@/platform/runtime/commands";
import { CloseIcon } from "@/shared/icons/static";
import { showToast } from "@/shared/ui/toast";
import { cn } from "@skriuw/shared/helpers/cn";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { DatePicker } from "@/shared/ui/date-picker";
import { Select } from "@/shared/ui/select";
import { occurrenceMention } from "@skriuw/renderer-core/references/calendar-references";
import { EventOverview } from "./event-overview";
import { ReferenceTextField } from "./event-text-field";
import { editedContent, loadEventDetail, runSteps, type LoadedEventDetail } from "./event-actions";
import { GoogleSharingFields, LinkField, useGoogleSharing } from "./event-panel-fields";
import { CALENDAR_PROVIDER_NAMES } from "./providers";
import type { PanelTarget } from "./panel-controller";
import { deviceZone, useRangeCalendars } from "./ranges";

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

function reminderLabel(reminders: number[] | null): string | null {
  const value = reminderValue(reminders);
  if (value === "default" || value === "none") return null;
  return REMINDERS.find((option) => option.value === value)?.label ?? `${value} minutes before`;
}

function repeatLabel(repeat: EventRepeat): string | null {
  if (repeat === "none") return null;
  if (repeat === "custom") return "Repeats on a custom rule";
  return REPEATS.find((option) => option.value === repeat)?.label ?? null;
}

function linkLabel(store: RendererStore, link: CalendarEventLink | undefined): string | null {
  const state = store.getState();
  if (link?.noteId) {
    const id = link.noteId;
    return state.metadata.get(id)?.title || state.nodes.get(id)?.title || "Untitled";
  }
  if (link?.taskId) return state.tasks.get(link.taskId)?.title || "Untitled task";
  return null;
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

type Scope = "one" | "following" | "all";

const SHOW_AS = [
  { value: "busy" as const, label: "Busy" },
  { value: "free" as const, label: "Free" },
];

const STATUSES = [
  { value: "confirmed" as const, label: "Confirmed" },
  { value: "tentative" as const, label: "Tentative" },
];

async function splitAt(
  master: CalendarEvent,
  occurrence: EventOccurrence,
  draft: EventDraft,
): Promise<SplitCalendarSeries> {
  const tail = followingTail(master, draft, newId(), Date.now());
  return planCalendarSplit(master.id, occurrence.originalStart ?? "", tail);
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
  const titleRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const formId = useId();
  const [loaded, setLoaded] = useState<LoadedEventDetail | null>(null);
  const [draft, setDraft] = useState<EventDraft | null>(() => {
    if (target.kind !== "new") return null;
    function writable(id: string | null | undefined): id is string {
      return calendars.some((calendar) => calendar.id === id && calendar.access !== "reader");
    }
    const chosen = calendarDefaultId(store.getState().settings);
    const named = calendars.find(
      (calendar) => calendar.name.toLowerCase() === target.calendarName?.toLowerCase(),
    )?.id;
    const preferred = writable(target.calendarId)
      ? target.calendarId
      : writable(named)
        ? named
        : writable(chosen)
          ? chosen
          : (calendars.find((calendar) => calendar.access !== "reader")?.id ?? DEFAULT_CALENDAR_ID);
    const fresh = newEventRangeDraft(target, preferred, zone);
    const titled = { ...fresh, title: target.title ?? fresh.title };
    return target.undated === true ? { ...titled, startDay: "", endDay: "" } : titled;
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(target.kind === "new");
  const [shownDraft, setShownDraft] = useState<EventDraft | null>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const occurrence = target.kind === "occurrence" ? target.occurrence : null;
  const recurring = occurrence !== null && occurrence.seriesId !== null;

  useEffect(() => {
    if (occurrence === null) return;
    let live = true;
    void loadEventDetail(occurrence).then(
      (result) => {
        if (!live) return;
        setLoaded(result);
        const row = result.current ?? result.master;
        const opened: EventDraft = {
          ...draftFromOccurrence(
            occurrence,
            result.master,
            zone,
            result.current?.details.description ?? result.master?.details.description ?? "",
          ),
          ...(row
            ? {
                transparency: row.details.transparency,
                status: row.status.status === "tentative" ? "tentative" : "confirmed",
                link: row.link,
              }
            : {}),
        };
        setDraft(opened);
        setShownDraft(opened);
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
    if (draft === null) return;
    if (editing) titleRef.current?.focus();
    else editRef.current?.focus();
  }, [draft === null, editing]);

  function stopEditing(): void {
    setDraft(shownDraft);
    sharing.reset();
    setError(null);
    setEditing(false);
  }

  function update(change: Partial<EventDraft>): void {
    setDraft((current) => (current ? { ...current, ...change } : current));
    setError(null);
  }

  const shownCalendarId = occurrence?.calendarId ?? draft?.calendarId ?? "";
  const moving =
    occurrence !== null && draft !== null && draft.calendarId !== occurrence.calendarId;
  const from = calendars.find((calendar) => calendar.id === occurrence?.calendarId);
  const to = calendars.find((calendar) => calendar.id === draft?.calendarId);
  const copying = moving && from !== undefined && to !== undefined && !movesInPlace(from, to);
  const shownKind = calendars.find((calendar) => calendar.id === shownCalendarId)?.kind;
  const remote = shownKind !== undefined && shownKind !== "local";
  const readOnly = occurrence !== null && !occurrence.editable;
  const sharingEventId =
    shownKind === "google" && occurrence !== null && loaded !== null
      ? (loaded.current?.id ?? loaded.master?.id ?? null)
      : null;
  const sharing = useGoogleSharing(sharingEventId);

  function withSharing(steps: CalendarWriteStep[]): CalendarWriteStep[] {
    const shown = sharing.shown;
    if (!sharing.changed || shown === null || sharingEventId === null) return steps;
    const write: GoogleCalendarWrite = {
      kind: "sharing",
      eventId: sharingEventId,
      visibility: shown.visibility,
      attendees: shown.attendees,
    };
    return [...steps, write];
  }

  async function run(steps: CalendarWriteStep[], message: string) {
    setSaving(true);
    const ok = await runSteps(store, steps, message);
    setSaving(false);
    if (ok) onClose();
  }

  function moveOneDate(): void {
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null || draft === null || !from || !to) return;
    const now = Date.now();
    const single = { ...draft, repeat: "none" as const, rrule: null, calendarId: to.id };
    const create: CalendarWriteStep =
      to.kind !== "local"
        ? googleSave(single, null, "all")
        : createEventOperations(single, calendars, newId(), now);
    const remove: CalendarWriteStep =
      from.kind !== "local"
        ? googleDelete({ master, current, occurrence }, "one")
        : deleteOneDateOperations(master, current, occurrence, newId(), now);
    void run([create, remove], "The date was not moved");
  }

  function moveAndSave(): void {
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null || draft === null || !from || !to) return;
    const now = Date.now();
    const move = calendarMoveSteps(
      master,
      editedContent(master, occurrence, draft),
      from,
      to,
      newId(),
      now,
    );
    if (copying) {
      void run(move, "The event was not moved");
      return;
    }
    const kept = { ...draft, calendarId: from.id };
    const edit: CalendarWriteStep = remote
      ? googleSave(kept, { master, current, occurrence }, "all")
      : recurring
        ? updateAllDatesOperations(master, occurrence, kept, now)
        : updateEventOperations(master, kept, now);
    void run([edit, ...move], "The event was not moved");
  }

  async function saveFollowing(master: CalendarEvent) {
    if (draft === null || occurrence === null) return;
    setSaving(true);
    try {
      const split = await splitAt(master, occurrence, draft);
      const now = Date.now();
      const steps: CalendarWriteStep[] = remote
        ? [
            {
              kind: "create",
              calendarId: occurrence.calendarId,
              time: split.tail.time,
              details: split.tail.details,
              status: draft.status ?? null,
              ...(sharing.shown === null
                ? {}
                : {
                    sharing: {
                      visibility: sharing.shown.visibility,
                      attendees: sharing.shown.attendees,
                    },
                  }),
            },
            { kind: "update", eventId: master.id, time: split.head, details: master.details },
          ]
        : [[{ type: "split_calendar_series", ...split, at: now }]];
      await run(steps, "The dates were not saved");
    } catch (failure) {
      setSaving(false);
      showToast({ message: `The dates were not saved: ${String(failure)}` });
    }
  }

  function save(scope: Scope): void {
    if (draft === null) return;
    const problem = validateDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    if (moving) {
      if (recurring && scope === "one") moveOneDate();
      else moveAndSave();
      return;
    }
    const now = Date.now();
    if (target.kind === "new") {
      void run(
        [
          remote
            ? googleSave(draft, null, "all")
            : createEventOperations(draft, calendars, newId(), now),
        ],
        "The event was not saved",
      );
      return;
    }
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null) return;
    if (scope === "following") {
      void saveFollowing(master);
    } else if (remote) {
      void run(
        withSharing([googleSave(draft, { master, current, occurrence }, scope)]),
        "The calendar did not save it",
      );
    } else if (!recurring) {
      void run([updateEventOperations(master, draft, now)], "The event was not saved");
    } else if (scope === "one") {
      void run(
        [updateOneDateOperations(master, current, occurrence, draft, newId(), now)],
        "The date was not saved",
      );
    } else {
      const operations = updateAllDatesOperations(master, occurrence, draft, now);
      if (current !== null && current.id !== master.id) {
        operations.push(...updateEventOperations(current, draft, now, true));
      }
      void run([operations], "The series was not saved");
    }
  }

  async function removeFollowing(master: CalendarEvent) {
    if (draft === null || occurrence === null) return;
    setSaving(true);
    try {
      const shown = draftFromOccurrence(occurrence, master, zone, master.details.description);
      const split = await splitAt(master, occurrence, shown);
      const step: CalendarWriteStep = remote
        ? { kind: "update", eventId: master.id, time: split.head, details: master.details }
        : [
            {
              type: "update_calendar_event",
              id: master.id,
              change: { group: "time", time: split.head },
              at: Date.now(),
            },
            ...split.moved.flatMap((id) => deleteEventOperations(id, Date.now())),
          ];
      await run([step], "The dates were not deleted");
    } catch (failure) {
      setSaving(false);
      showToast({ message: `The dates were not deleted: ${String(failure)}` });
    }
  }

  function remove(scope: Scope): void {
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null) return;
    const now = Date.now();
    if (scope === "following") {
      void removeFollowing(master);
    } else if (remote) {
      void run(
        [googleDelete({ master, current, occurrence }, scope)],
        "The calendar did not delete it",
      );
    } else if (recurring && scope === "one") {
      void run(
        [deleteOneDateOperations(master, current, occurrence, newId(), now)],
        "The date was not deleted",
      );
    } else {
      void run([deleteEventOperations(master.id, now)], "The event was not deleted");
    }
  }

  const writable = calendars
    .filter((calendar) => calendar.access !== "reader")
    .toSorted((left, right) => Number(left.kind !== "local") - Number(right.kind !== "local"));
  const mixed = new Set(writable.map((calendar) => calendar.kind)).size > 1;
  const calendarOptions =
    writable.length === 0
      ? [{ value: DEFAULT_CALENDAR_ID, label: "Calendar" }]
      : writable.map((calendar) => ({
          value: calendar.id,
          label: calendar.name,
          group: mixed ? CALENDAR_PROVIDER_NAMES[calendar.kind] : undefined,
        }));
  const oneDateOnly = recurring && loaded?.current?.seriesId != null;
  const following =
    recurring &&
    !oneDateOnly &&
    !moving &&
    loaded?.master != null &&
    occurrence !== null &&
    !isFirstDate(loaded.master, occurrence);

  return (
    <aside
      aria-label={target.kind === "new" ? "New event" : "Event"}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          if (editing && target.kind === "occurrence") stopEditing();
          else onClose();
        } else if (
          !editing &&
          !readOnly &&
          draft !== null &&
          event.key.toLowerCase() === "e" &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          event.preventDefault();
          setEditing(true);
        } else if (
          editing &&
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
          {target.kind === "new"
            ? "New event"
            : editing
              ? "Edit event"
              : recurring
                ? "Repeating event"
                : "Event"}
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
      ) : !editing ? (
        <EventOverview
          store={store}
          mention={occurrence === null ? null : occurrenceMention(occurrence)}
          draft={draft}
          calendarName={from?.name ?? "Calendar"}
          calendarColor={from?.color}
          repeatLabel={oneDateOnly ? null : repeatLabel(draft.repeat)}
          reminderLabel={reminderLabel(draft.reminders)}
          linkLabel={linkLabel(store, draft.link)}
          sharing={sharingEventId !== null ? sharing.shown : null}
        />
      ) : (
        <form
          id={formId}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            save(oneDateOnly ? "one" : "all");
          }}
        >
          <ReferenceTextField
            store={store}
            fieldRef={titleRef}
            ariaLabel="Title"
            placeholder="Title"
            value={draft.title}
            onChange={(title) => update({ title })}
            className={cn(field, "h-9 w-full text-[15px] font-[560] pointer-coarse:h-11")}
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
              <DatePicker
                label="Starts"
                value={draft.startDay}
                onChange={(startDay) => {
                  const span =
                    draft.startDay === ""
                      ? 0
                      : Date.parse(draft.endDay) - Date.parse(draft.startDay);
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
                  aria-label="Start time"
                  value={draft.startTime}
                  onChange={(event) => update({ startTime: event.target.value })}
                  className={cn(field, "w-[7.5rem] max-[380px]:w-full pointer-coarse:h-10")}
                />
              </Row>
            )}
            <Row label="Ends">
              <DatePicker
                label="Ends"
                value={draft.endDay}
                onChange={(endDay) => update({ endDay })}
                className={cn(field, "pointer-coarse:h-10")}
              />
            </Row>
            {draft.allDay ? null : (
              <Row label="At">
                <input
                  type="time"
                  aria-label="End time"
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
          {readOnly ? null : (
            <Row label="Calendar">
              <Select
                label="Calendar"
                value={draft.calendarId}
                options={calendarOptions}
                onChange={(calendarId) => update({ calendarId })}
                triggerClassName="w-full"
              />
              {moving && oneDateOnly ? (
                <span>Moves this date out of the series.</span>
              ) : copying ? (
                <span>
                  {recurring
                    ? "Moving all dates copies them there and removes them here. Changes to single dates stay behind."
                    : "Copies the event there and removes it here."}
                </span>
              ) : null}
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
            <ReferenceTextField
              store={store}
              multiline
              placeholder="Use # for tags and $ for people"
              value={draft.description}
              onChange={(description) => update({ description })}
              className={cn(field, "h-auto w-full resize-y py-1.5")}
            />
          </Row>
          <div className="grid grid-cols-2 gap-2 max-[380px]:grid-cols-1">
            <Row label="Show as">
              <Select
                label="Show as"
                value={draft.transparency ?? "busy"}
                options={SHOW_AS}
                onChange={(transparency) => update({ transparency })}
                triggerClassName="w-full"
              />
            </Row>
            <Row label="Status">
              <Select
                label="Status"
                value={draft.status ?? "confirmed"}
                options={STATUSES}
                onChange={(status) => update({ status })}
                triggerClassName="w-full"
              />
            </Row>
          </div>
          {remote || copying ? null : (
            <LinkField store={store} link={draft.link} onChange={(link) => update({ link })} />
          )}
          {sharingEventId !== null && !moving ? <GoogleSharingFields sharing={sharing} /> : null}
          {error ? <p className="m-0 text-[12px] text-destructive">{error}</p> : null}
          {readOnly ? (
            <p className="m-0 text-[12px] text-theme-secondary">This calendar is read-only.</p>
          ) : null}
        </form>
      )}
      {draft === null ? null : (
        <div
          className={cn(
            "flex shrink-0 gap-2 border-t border-border p-3 pb-[max(0.75rem,var(--safe-bottom))]",
            editing ? "flex-col" : "flex-row flex-wrap items-start",
          )}
        >
          {!editing ? (
            readOnly ? (
              <p className="m-0 text-[12px] text-theme-secondary">This calendar is read-only.</p>
            ) : (
              <Button
                ref={editRef}
                variant="primary"
                title="Edit (E)"
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
            )
          ) : null}
          <div className={cn("flex flex-wrap gap-2", (readOnly || !editing) && "hidden")}>
            {recurring && !oneDateOnly ? (
              <>
                <Button variant="primary" disabled={saving} onClick={() => save("one")}>
                  {moving ? "Move this date" : "Save this date"}
                </Button>
                {following ? (
                  <Button disabled={saving} onClick={() => save("following")}>
                    This and following
                  </Button>
                ) : null}
                <Button disabled={saving} onClick={() => save("all")}>
                  {moving ? "Move all dates" : "Save all dates"}
                </Button>
              </>
            ) : (
              <Button type="submit" form={formId} variant="primary" disabled={saving}>
                Save
              </Button>
            )}
            {target.kind === "occurrence" ? (
              <Button disabled={saving} onClick={stopEditing}>
                Cancel
              </Button>
            ) : null}
          </div>
          {target.kind === "occurrence" && !readOnly && !editing ? (
            <div className="flex flex-wrap gap-2">
              {recurring ? (
                <>
                  <Button variant="danger" disabled={saving} onClick={() => remove("one")}>
                    Delete this date
                  </Button>
                  {following ? (
                    <Button variant="danger" disabled={saving} onClick={() => remove("following")}>
                      Delete this and following
                    </Button>
                  ) : null}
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
