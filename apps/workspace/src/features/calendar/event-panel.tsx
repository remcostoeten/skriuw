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
import { meetingLink } from "@skriuw/renderer-core/calendar/meeting-link";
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
import {
  GoogleSharingFields,
  JoinCallButton,
  LinkField,
  useGoogleSharing,
} from "./event-panel-fields";
import { CALENDAR_PROVIDER_NAMES } from "./providers";
import type { PanelTarget } from "./panel-controller";
import { deviceZone, useRangeCalendars } from "./ranges";
import { setCalendarHidden } from "./visibility";
import { useT } from "@/shared/i18n/use-t";
import { t } from "@/shared/i18n/translate";
import { draftProblemText } from "./text";

export type { PanelTarget } from "./panel-controller";

type Props = {
  store: RendererStore;
  target: PanelTarget;
  onClose: () => void;
};

const REPEATS: { value: EventRepeat; label: string }[] = [
  {
    value: "none",
    get label() {
      return t("calendar.doesNotRepeat");
    },
  },
  {
    value: "daily",
    get label() {
      return t("calendar.everyDay");
    },
  },
  {
    value: "weekly",
    get label() {
      return t("calendar.everyWeek");
    },
  },
  {
    value: "monthly",
    get label() {
      return t("calendar.everyMonth");
    },
  },
  {
    value: "yearly",
    get label() {
      return t("calendar.everyYear");
    },
  },
];

const REMINDERS: { value: string; label: string }[] = [
  {
    value: "default",
    get label() {
      return t("calendar.reminderDefault");
    },
  },
  {
    value: "none",
    get label() {
      return t("calendar.noReminder");
    },
  },
  {
    value: "0",
    get label() {
      return t("calendar.atStart");
    },
  },
  {
    value: "5",
    get label() {
      return t("calendar.minutesBefore5");
    },
  },
  {
    value: "10",
    get label() {
      return t("calendar.minutesBefore10");
    },
  },
  {
    value: "30",
    get label() {
      return t("calendar.minutesBefore30");
    },
  },
  {
    value: "60",
    get label() {
      return t("calendar.hourBefore");
    },
  },
  {
    value: "1440",
    get label() {
      return t("calendar.dayBefore");
    },
  },
];

function reminderValue(reminders: number[] | null): string {
  if (reminders === null) return "default";
  const first = reminders[0];
  return first === undefined ? "none" : String(first);
}

function reminderLabel(reminders: number[] | null): string | null {
  const value = reminderValue(reminders);
  if (value === "default" || value === "none") return null;
  return (
    REMINDERS.find((option) => option.value === value)?.label ??
    t("calendar.minutesBefore", { minutes: value })
  );
}

function repeatLabel(repeat: EventRepeat): string | null {
  if (repeat === "none") return null;
  if (repeat === "custom") return t("calendar.customRuleRepeats");
  return REPEATS.find((option) => option.value === repeat)?.label ?? null;
}

function linkLabel(store: RendererStore, link: CalendarEventLink | undefined): string | null {
  const state = store.getState();
  if (link?.noteId) {
    const id = link.noteId;
    return state.metadata.get(id)?.title || state.nodes.get(id)?.title || t("calendar.untitled");
  }
  if (link?.taskId) return state.tasks.get(link.taskId)?.title || t("calendar.untitledTask");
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
  {
    value: "busy" as const,
    get label() {
      return t("calendar.busy");
    },
  },
  {
    value: "free" as const,
    get label() {
      return t("calendar.free");
    },
  },
];

const STATUSES = [
  {
    value: "confirmed" as const,
    get label() {
      return t("calendar.confirmed");
    },
  },
  {
    value: "tentative" as const,
    get label() {
      return t("calendar.tentative");
    },
  },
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
  const t = useT();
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
  const call =
    occurrence === null || occurrence.status === "cancelled" || draft === null
      ? null
      : (meetingLink(draft.location, draft.description) ??
        (sharingEventId === null ? null : (sharing.shown?.call ?? null)));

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
    if (!ok) return;
    if (draft && (occurrence === null || moving)) setCalendarHidden(store, draft.calendarId, false);
    onClose();
  }

  function moveOneDate(): void {
    const { master, current } = loaded ?? { master: null, current: null };
    if (master === null || occurrence === null || draft === null || !from || !to) return;
    if (from.access === "reader" || to.access === "reader") {
      showToast({ message: t("calendar.dateNotMoved") });
      return;
    }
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
    void run([create, remove], t("calendar.dateNotMoved"));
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
    if (move.length === 0) {
      showToast({ message: t("calendar.eventNotMoved") });
      return;
    }
    if (copying) {
      void run(move, t("calendar.eventNotMoved"));
      return;
    }
    const kept = { ...draft, calendarId: from.id };
    const edit: CalendarWriteStep = remote
      ? googleSave(kept, { master, current, occurrence }, "all")
      : recurring
        ? updateAllDatesOperations(master, occurrence, kept, now)
        : updateEventOperations(master, kept, now);
    void run([edit, ...move], t("calendar.eventNotMoved"));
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
      await run(steps, t("calendar.datesNotSaved"));
    } catch (failure) {
      setSaving(false);
      showToast({ message: t("calendar.datesNotSavedReason", { reason: String(failure) }) });
    }
  }

  function save(scope: Scope): void {
    if (draft === null) return;
    const problem = validateDraft(draft);
    if (problem) {
      setError(draftProblemText(problem));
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
        t("calendar.eventNotSaved"),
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
        t("calendar.calendarDidNotSave"),
      );
    } else if (!recurring) {
      void run([updateEventOperations(master, draft, now)], t("calendar.eventNotSaved"));
    } else if (scope === "one") {
      void run(
        [updateOneDateOperations(master, current, occurrence, draft, newId(), now)],
        t("calendar.dateNotSaved"),
      );
    } else {
      const operations = updateAllDatesOperations(master, occurrence, draft, now);
      if (current !== null && current.id !== master.id) {
        operations.push(...updateEventOperations(current, draft, now, true));
      }
      void run([operations], t("calendar.seriesNotSaved"));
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
      await run([step], t("calendar.datesNotDeleted"));
    } catch (failure) {
      setSaving(false);
      showToast({ message: t("calendar.datesNotDeletedReason", { reason: String(failure) }) });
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
        t("calendar.calendarDidNotDelete"),
      );
    } else if (recurring && scope === "one") {
      void run(
        [deleteOneDateOperations(master, current, occurrence, newId(), now)],
        t("calendar.dateNotDeleted"),
      );
    } else {
      void run([deleteEventOperations(master.id, now)], t("calendar.eventNotDeleted"));
    }
  }

  const writable = calendars
    .filter((calendar) => calendar.access !== "reader")
    .toSorted((left, right) => Number(left.kind !== "local") - Number(right.kind !== "local"));
  const mixed = new Set(writable.map((calendar) => calendar.kind)).size > 1;
  const calendarOptions =
    writable.length === 0
      ? [{ value: DEFAULT_CALENDAR_ID, label: t("calendar.calendar") }]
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
      aria-label={target.kind === "new" ? t("calendar.newEvent") : t("calendar.event")}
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
            ? t("calendar.newEvent")
            : editing
              ? t("calendar.editEvent")
              : recurring
                ? t("calendar.repeatingEvent")
                : t("calendar.event")}
        </span>
        <button
          type="button"
          aria-label={t("calendar.close")}
          onClick={onClose}
          className="flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground pointer-coarse:size-10"
        >
          <CloseIcon className="size-3.5" />
        </button>
      </div>
      {draft === null ? (
        <div className="p-3 text-[12.5px] text-theme-secondary">
          {error ?? t("calendar.loading")}
        </div>
      ) : !editing ? (
        <EventOverview
          store={store}
          mention={occurrence === null ? null : occurrenceMention(occurrence)}
          draft={draft}
          call={call}
          calendarName={from?.name ?? t("calendar.calendar")}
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
            ariaLabel={t("calendar.title")}
            placeholder={t("calendar.title")}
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
            {t("calendar.allDay")}
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 max-[380px]:grid-cols-1">
            <Row label={t("calendar.starts")}>
              <DatePicker
                label={t("calendar.starts")}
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
              <Row label={t("calendar.at")}>
                <input
                  type="time"
                  aria-label={t("calendar.startTime")}
                  value={draft.startTime}
                  onChange={(event) => update({ startTime: event.target.value })}
                  className={cn(field, "w-[7.5rem] max-[380px]:w-full pointer-coarse:h-10")}
                />
              </Row>
            )}
            <Row label={t("calendar.ends")}>
              <DatePicker
                label={t("calendar.ends")}
                value={draft.endDay}
                onChange={(endDay) => update({ endDay })}
                className={cn(field, "pointer-coarse:h-10")}
              />
            </Row>
            {draft.allDay ? null : (
              <Row label={t("calendar.at")}>
                <input
                  type="time"
                  aria-label={t("calendar.endTime")}
                  value={draft.endTime}
                  onChange={(event) => update({ endTime: event.target.value })}
                  className={cn(field, "w-[7.5rem] max-[380px]:w-full pointer-coarse:h-10")}
                />
              </Row>
            )}
          </div>
          {call ? <JoinCallButton call={call} /> : null}
          {oneDateOnly ? null : (
            <Row label={t("calendar.repeat")}>
              <Select
                label={t("calendar.repeat")}
                value={draft.repeat}
                options={
                  draft.repeat === "custom"
                    ? [...REPEATS, { value: "custom" as const, label: t("calendar.customRule") }]
                    : REPEATS
                }
                onChange={(repeat) => update({ repeat })}
                triggerClassName="w-full"
              />
            </Row>
          )}
          {readOnly ? null : (
            <Row label={t("calendar.calendar")}>
              <Select
                label={t("calendar.calendar")}
                value={draft.calendarId}
                options={calendarOptions}
                onChange={(calendarId) => update({ calendarId })}
                triggerClassName="w-full"
              />
              {moving && oneDateOnly ? (
                <span>{t("calendar.movesOutOfSeries")}</span>
              ) : copying ? (
                <span>{recurring ? t("calendar.movingAllDates") : t("calendar.copiesEvent")}</span>
              ) : null}
            </Row>
          )}
          <Row label={t("calendar.reminder")}>
            <Select
              label={t("calendar.reminder")}
              value={reminderValue(draft.reminders)}
              options={
                REMINDERS.some((option) => option.value === reminderValue(draft.reminders))
                  ? REMINDERS
                  : [
                      ...REMINDERS,
                      {
                        value: reminderValue(draft.reminders),
                        label: t("calendar.minutesBefore", {
                          minutes: reminderValue(draft.reminders),
                        }),
                      },
                    ]
              }
              onChange={(value) => update({ reminders: remindersOf(value) })}
              triggerClassName="w-full"
            />
          </Row>
          <Row label={t("calendar.location")}>
            <input
              value={draft.location}
              onChange={(event) => update({ location: event.target.value })}
              className={field}
            />
          </Row>
          <Row label={t("calendar.notes")}>
            <ReferenceTextField
              store={store}
              multiline
              placeholder={t("calendar.descriptionPlaceholder")}
              value={draft.description}
              onChange={(description) => update({ description })}
              className={cn(field, "h-auto w-full resize-y py-1.5")}
            />
          </Row>
          <div className="grid grid-cols-2 gap-2 max-[380px]:grid-cols-1">
            <Row label={t("calendar.showAs")}>
              <Select
                label={t("calendar.showAs")}
                value={draft.transparency ?? "busy"}
                options={SHOW_AS}
                onChange={(transparency) => update({ transparency })}
                triggerClassName="w-full"
              />
            </Row>
            <Row label={t("calendar.status")}>
              <Select
                label={t("calendar.status")}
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
            <p className="m-0 text-[12px] text-theme-secondary">
              {t("calendar.calendarIsReadOnly")}
            </p>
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
              <p className="m-0 text-[12px] text-theme-secondary">
                {t("calendar.calendarIsReadOnly")}
              </p>
            ) : (
              <Button
                ref={editRef}
                variant="primary"
                title={t("calendar.editShortcut")}
                onClick={() => setEditing(true)}
              >
                {t("calendar.edit")}
              </Button>
            )
          ) : null}
          <div className={cn("flex flex-wrap gap-2", (readOnly || !editing) && "hidden")}>
            {recurring && !oneDateOnly ? (
              <>
                <Button variant="primary" disabled={saving} onClick={() => save("one")}>
                  {moving ? t("calendar.moveThisDate") : t("calendar.saveThisDate")}
                </Button>
                {following ? (
                  <Button disabled={saving} onClick={() => save("following")}>
                    {t("calendar.thisAndFollowing")}
                  </Button>
                ) : null}
                <Button disabled={saving} onClick={() => save("all")}>
                  {moving ? t("calendar.moveAllDates") : t("calendar.saveAllDates")}
                </Button>
              </>
            ) : (
              <Button type="submit" form={formId} variant="primary" disabled={saving}>
                {t("calendar.save")}
              </Button>
            )}
            {target.kind === "occurrence" ? (
              <Button disabled={saving} onClick={stopEditing}>
                {t("calendar.cancel")}
              </Button>
            ) : null}
          </div>
          {target.kind === "occurrence" && !readOnly && !editing ? (
            <div className="flex flex-wrap gap-2">
              {recurring ? (
                <>
                  <Button variant="danger" disabled={saving} onClick={() => remove("one")}>
                    {t("calendar.deleteThisDate")}
                  </Button>
                  {following ? (
                    <Button variant="danger" disabled={saving} onClick={() => remove("following")}>
                      {t("calendar.deleteThisAndFollowing")}
                    </Button>
                  ) : null}
                  <Button variant="danger" disabled={saving} onClick={() => remove("all")}>
                    {t("calendar.deleteAllDates")}
                  </Button>
                </>
              ) : (
                <Button variant="danger" disabled={saving} onClick={() => remove("all")}>
                  {t("calendar.delete")}
                </Button>
              )}
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
}
