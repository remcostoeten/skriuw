import { useState, type MouseEvent, type ReactNode } from "react";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import type { CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import type { EventRepeat, PasteTarget } from "@skriuw/renderer-core/calendar/editing";
import { formatClock, snapMinute } from "@skriuw/renderer-core/calendar/layout";
import { occurrenceDays } from "@skriuw/renderer-core/calendar/ranges";
import { isDateKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { listDate } from "@/shared/i18n/dates";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import {
  ArrowRightIcon,
  CalendarDaysIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  Trash2Icon,
} from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { dotClass } from "./colors";
import {
  copiedOccurrence,
  copyOccurrence,
  copyOccurrenceDetails,
  deleteOccurrence,
  duplicateOccurrence,
  moveOccurrence,
  moveOccurrenceToCalendar,
  pasteOccurrence,
  setOccurrenceRepeat,
} from "./event-actions";
import { openCalendarDay, openCalendarToday, openCalendarView } from "./navigation";
import type { NewEventRequest } from "./panel-controller";
import { CALENDAR_PROVIDER_NAMES } from "./providers";
import { calendarRanges, deviceZone, useRangeCalendars } from "./ranges";
import { setCalendarHidden } from "./visibility";

export const CALENDAR_HOUR_PX = 44;

type Target =
  | { kind: "event"; occurrence: EventOccurrence; day: DateKey | null }
  | { kind: "slot"; day: DateKey; startMinute: number }
  | { kind: "day"; day: DateKey; preferAllDay: boolean }
  | { kind: "surface" };

type Props = {
  store: RendererStore;
  view: CalendarViewName;
  date: DateKey;
  today: DateKey;
  compact: boolean;
  onOpenEvent: (occurrence: EventOccurrence) => void;
  onCreateEvent: (request: NewEventRequest) => void;
  onEventDeleted?: (occurrenceKey: string) => void;
  children: ReactNode;
};

const REPEAT_CHOICES: readonly { repeat: Exclude<EventRepeat, "custom">; label: string }[] = [
  {
    repeat: "none",
    get label() {
      return t("calendar.doesNotRepeat");
    },
  },
  {
    repeat: "daily",
    get label() {
      return t("calendar.daily");
    },
  },
  {
    repeat: "weekly",
    get label() {
      return t("calendar.weekly");
    },
  },
  {
    repeat: "monthly",
    get label() {
      return t("calendar.monthly");
    },
  },
  {
    repeat: "yearly",
    get label() {
      return t("calendar.yearly");
    },
  },
];

const VIEW_CHOICES: readonly { view: CalendarViewName; label: string }[] = [
  {
    view: "day",
    get label() {
      return t("calendar.day");
    },
  },
  {
    view: "week",
    get label() {
      return t("calendar.week");
    },
  },
  {
    view: "month",
    get label() {
      return t("calendar.month");
    },
  },
  {
    view: "agenda",
    get label() {
      return t("calendar.agenda");
    },
  },
];

function resolveTarget(event: MouseEvent<HTMLElement>): Target {
  const origin = event.target as HTMLElement | null;
  if (!origin) return { kind: "surface" };

  const eventEl = origin.closest<HTMLElement>("[data-event-key]");
  const eventKey = eventEl?.dataset.eventKey;
  if (eventKey) {
    const occurrence = calendarRanges.findOccurrence(eventKey);
    if (occurrence) {
      const dayAttr =
        eventEl.dataset.calendarDay ??
        origin.closest<HTMLElement>("[data-calendar-day]")?.dataset.calendarDay ??
        null;
      const day = dayAttr && isDateKey(dayAttr) ? dayAttr : null;
      return { kind: "event", occurrence, day };
    }
  }

  const slotEl = origin.closest<HTMLElement>("[data-calendar-slot]");
  if (slotEl) {
    const dayAttr = slotEl.dataset.day;
    if (dayAttr && isDateKey(dayAttr)) {
      const columnEl = slotEl.closest<HTMLElement>("[data-calendar-column]");
      let startMinute = Number(slotEl.dataset.hour ?? "9") * 60;
      if (columnEl) {
        const rect = columnEl.getBoundingClientRect();
        const relativeY = Math.max(0, Math.min(rect.height - 1, event.clientY - rect.top));
        const rawMinute = (relativeY / CALENDAR_HOUR_PX) * 60;
        startMinute = Math.min(1425, Math.floor(snapMinute(rawMinute, 15) / 15) * 15);
      }
      return { kind: "slot", day: dayAttr, startMinute };
    }
  }

  const allDayEl = origin.closest<HTMLElement>("[data-calendar-allday]");
  if (allDayEl) {
    const dayAttr = allDayEl.dataset.calendarAllday;
    if (dayAttr && isDateKey(dayAttr)) {
      return { kind: "day", day: dayAttr, preferAllDay: true };
    }
  }

  const dayEl = origin.closest<HTMLElement>("[data-calendar-day]");
  if (dayEl) {
    const dayAttr = dayEl.dataset.calendarDay;
    if (dayAttr && isDateKey(dayAttr)) {
      return { kind: "day", day: dayAttr, preferAllDay: false };
    }
  }

  return { kind: "surface" };
}

/**
 * @name CalendarContextMenu
 * @description One Radix context menu serving every calendar view: right-clicking
 * an event, time slot, day cell, all-day header, or empty canvas resolves the
 * target via data attributes with zero per-cell menu mounts.
 * @example <CalendarContextMenu store={store} view={view} ...>{children}</CalendarContextMenu>
 */
export function CalendarContextMenu({
  store,
  view,
  date,
  today,
  compact,
  onOpenEvent,
  onCreateEvent,
  onEventDeleted,
  children,
}: Props) {
  const t = useT();
  const [target, setTarget] = useState<Target | null>(null);
  const calendars = useRangeCalendars();

  function handleContextMenu(event: MouseEvent<HTMLElement>): void {
    // Allow native context menus inside text inputs, textareas, and the journal editor.
    const element = event.target as HTMLElement | null;
    if (element?.closest("input, textarea, [contenteditable='true'], .ProseMirror")) {
      return;
    }
    setTarget(resolveTarget(event));
  }

  const views = compact ? VIEW_CHOICES.filter((choice) => choice.view !== "week") : VIEW_CHOICES;

  function renderViewSubmenu() {
    return (
      <ContextMenuSub>
        <ContextMenuSubTrigger className="gap-2">
          <CalendarIcon className="h-4 w-4" />
          {t("calendar.switchView")}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-36">
          {views.map((choice) => (
            <ContextMenuItem
              key={choice.view}
              onClick={() => openCalendarView(store, choice.view)}
              className="gap-2"
            >
              <CheckIcon
                className={cn("h-3.5 w-3.5", choice.view === view ? "opacity-100" : "opacity-0")}
              />
              {choice.label}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    );
  }

  function renderEventMenu(occurrence: EventOccurrence, fallbackDay: DateKey | null) {
    const recurring = occurrence.seriesId !== null;
    const zone = deviceZone();
    const [occurrenceDay] = occurrenceDays(occurrence, zone);
    const eventDay = isDateKey(occurrenceDay) ? occurrenceDay : (fallbackDay ?? date);
    const calendarTargets = occurrence.editable
      ? calendars.filter((calendar) => calendar.access !== "reader")
      : [];

    async function remove(scope: "one" | "all"): Promise<void> {
      const ok = await deleteOccurrence(store, calendars, occurrence, scope);
      if (ok) onEventDeleted?.(occurrence.key);
    }

    async function moveToCalendar(calendarId: string): Promise<void> {
      const ok = await moveOccurrenceToCalendar(store, calendars, occurrence, calendarId);
      if (ok) setCalendarHidden(store, calendarId, false);
    }

    return (
      <>
        <ContextMenuLabel className="max-w-56 truncate">
          {occurrence.title || t("calendar.untitledEvent")}
        </ContextMenuLabel>
        <ContextMenuItem onClick={() => onOpenEvent(occurrence)} className="gap-2">
          <PencilIcon className="h-4 w-4" />
          {occurrence.editable ? t("calendar.editEvent") : t("calendar.viewDetails")}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => void duplicateOccurrence(store, calendars, occurrence)}
          className="gap-2"
        >
          <CopyIcon className="h-4 w-4" />
          {t("calendar.duplicate")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => copyOccurrence(occurrence)} className="gap-2">
          <CopyIcon className="h-4 w-4" />
          {t("calendar.copy")}
        </ContextMenuItem>
        {occurrence.editable ? (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="gap-2">
              <RepeatIcon className="h-4 w-4" />
              {t("calendar.repeat")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              {REPEAT_CHOICES.map((choice) => (
                <ContextMenuItem
                  key={choice.repeat}
                  onClick={() =>
                    void setOccurrenceRepeat(store, calendars, occurrence, choice.repeat)
                  }
                  className="gap-2"
                >
                  <CheckIcon
                    className={cn(
                      "h-3.5 w-3.5",
                      choice.repeat === "none" && !recurring ? "opacity-100" : "opacity-0",
                    )}
                  />
                  {choice.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        ) : null}
        {occurrence.editable ? (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="gap-2">
              <ArrowRightIcon className="h-4 w-4" />
              {t("calendar.moveTo")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              {eventDay !== today ? (
                <ContextMenuItem
                  onClick={() =>
                    void moveOccurrence(store, calendars, occurrence, {
                      kind: "moveToDay",
                      day: today,
                    })
                  }
                  className="gap-2"
                >
                  <CalendarDaysIcon className="h-4 w-4" />
                  {t("calendar.today")}
                </ContextMenuItem>
              ) : null}
              <ContextMenuItem
                onClick={() =>
                  void moveOccurrence(store, calendars, occurrence, { kind: "shiftDays", days: 1 })
                }
                className="gap-2"
              >
                <ArrowRightIcon className="h-4 w-4" />
                {t("calendar.nextDayShift")}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() =>
                  void moveOccurrence(store, calendars, occurrence, { kind: "shiftDays", days: 7 })
                }
                className="gap-2"
              >
                <CalendarIcon className="h-4 w-4" />
                {t("calendar.nextWeekShift")}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        ) : null}
        {calendarTargets.length > 1 ? (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="gap-2">
              <CalendarIcon className="h-4 w-4" />
              {t("calendar.calendar")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              {calendarTargets.map((calendar) => (
                <ContextMenuItem
                  key={calendar.id}
                  onClick={() => void moveToCalendar(calendar.id)}
                  className="gap-2"
                >
                  <span className={cn("size-2 shrink-0 rounded-full", dotClass(calendar.color))} />
                  <span className="flex-1 truncate">
                    {calendar.kind === "local"
                      ? calendar.name
                      : `${calendar.name} (${CALENDAR_PROVIDER_NAMES[calendar.kind]})`}
                  </span>
                  {calendar.id === occurrence.calendarId ? (
                    <CheckIcon className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        ) : null}
        <ContextMenuItem onClick={() => void copyOccurrenceDetails(occurrence)} className="gap-2">
          <CopyIcon className="h-4 w-4" />
          {t("calendar.copyDetails")}
        </ContextMenuItem>
        {view !== "day" ? (
          <ContextMenuItem onClick={() => openCalendarDay(store, eventDay)} className="gap-2">
            <CalendarDaysIcon className="h-4 w-4" />
            {t("calendar.openDate", { date: listDate(eventDay) })}
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        {occurrence.editable ? (
          recurring ? (
            <>
              <ContextMenuItem
                onClick={() => void remove("one")}
                className="gap-2 text-destructive focus:text-destructive"
              >
                <Trash2Icon className="h-4 w-4" />
                {t("calendar.deleteThisDate")}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => void remove("all")}
                className="gap-2 text-destructive focus:text-destructive"
              >
                <Trash2Icon className="h-4 w-4" />
                {t("calendar.deleteAllDates")}
              </ContextMenuItem>
            </>
          ) : (
            <ContextMenuItem
              onClick={() => void remove("all")}
              className="gap-2 text-destructive focus:text-destructive"
            >
              <Trash2Icon className="h-4 w-4" />
              {t("calendar.deleteEvent")}
            </ContextMenuItem>
          )
        ) : (
          <ContextMenuItem disabled className="gap-2">
            {t("calendar.readOnlyCalendar")}
          </ContextMenuItem>
        )}
      </>
    );
  }

  function renderPasteItem(target: PasteTarget, label: (title: string) => string) {
    const source = copiedOccurrence();
    if (source === null) return null;
    return (
      <ContextMenuItem
        onClick={() => void pasteOccurrence(store, calendars, target)}
        className="gap-2"
      >
        <CopyIcon className="h-4 w-4" />
        <span className="max-w-56 truncate">
          {label(source.title || t("calendar.untitledEvent"))}
        </span>
      </ContextMenuItem>
    );
  }

  function renderSlotMenu(day: DateKey, startMinute: number) {
    const endMinute = Math.min(1440, startMinute + 60);
    return (
      <>
        <ContextMenuLabel>
          {listDate(day)} · {formatClock(startMinute)}
        </ContextMenuLabel>
        <ContextMenuItem
          onClick={() =>
            onCreateEvent({
              day,
              startMinute,
              endMinute,
              allDay: false,
            })
          }
          className="gap-2"
        >
          <PlusIcon className="h-4 w-4" />
          {t("calendar.newEventAt", { time: formatClock(startMinute) })}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onCreateEvent({ day, hour: null, allDay: true })}
          className="gap-2"
        >
          <CalendarDaysIcon className="h-4 w-4" />
          {t("calendar.newAllDayEvent")}
        </ContextMenuItem>
        {renderPasteItem({ kind: "slot", day, startMinute }, (title) =>
          t("calendar.pasteAt", { title, time: formatClock(startMinute) }),
        )}
        <ContextMenuSeparator />
        {view !== "day" ? (
          <ContextMenuItem onClick={() => openCalendarDay(store, day)} className="gap-2">
            <CalendarDaysIcon className="h-4 w-4" />
            {t("calendar.openDayView")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem onClick={() => openCalendarToday(store)} className="gap-2">
          <ClockIcon className="h-4 w-4" />
          {t("calendar.goToToday")}
        </ContextMenuItem>
        {renderViewSubmenu()}
      </>
    );
  }

  function renderDayMenu(day: DateKey, preferAllDay: boolean) {
    return (
      <>
        <ContextMenuLabel>{listDate(day)}</ContextMenuLabel>
        {preferAllDay ? (
          <>
            <ContextMenuItem
              onClick={() => onCreateEvent({ day, hour: null, allDay: true })}
              className="gap-2"
            >
              <PlusIcon className="h-4 w-4" />
              {t("calendar.newAllDayEvent")}
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => onCreateEvent({ day, startMinute: 9 * 60, endMinute: 10 * 60 })}
              className="gap-2"
            >
              <ClockIcon className="h-4 w-4" />
              {t("calendar.newTimedEvent")}
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem
              onClick={() => onCreateEvent({ day, startMinute: 9 * 60, endMinute: 10 * 60 })}
              className="gap-2"
            >
              <PlusIcon className="h-4 w-4" />
              {t("calendar.newEvent")}
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => onCreateEvent({ day, hour: null, allDay: true })}
              className="gap-2"
            >
              <CalendarDaysIcon className="h-4 w-4" />
              {t("calendar.newAllDayEvent")}
            </ContextMenuItem>
          </>
        )}
        {renderPasteItem({ kind: "day", day }, (title) => t("calendar.pasteHere", { title }))}
        <ContextMenuSeparator />
        {view !== "day" ? (
          <ContextMenuItem onClick={() => openCalendarDay(store, day)} className="gap-2">
            <CalendarDaysIcon className="h-4 w-4" />
            {t("calendar.openDayView")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem onClick={() => openCalendarToday(store)} className="gap-2">
          <ClockIcon className="h-4 w-4" />
          {t("calendar.goToToday")}
        </ContextMenuItem>
        {renderViewSubmenu()}
      </>
    );
  }

  function renderSurfaceMenu() {
    return (
      <>
        <ContextMenuItem
          onClick={() =>
            onCreateEvent(
              view === "month"
                ? { day: date, hour: null, allDay: true }
                : { day: date, startMinute: 9 * 60, endMinute: 10 * 60 },
            )
          }
          className="gap-2"
        >
          <PlusIcon className="h-4 w-4" />
          {t("calendar.newEvent")}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => openCalendarToday(store)} className="gap-2">
          <ClockIcon className="h-4 w-4" />
          {t("calendar.goToToday")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {renderViewSubmenu()}
      </>
    );
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          onContextMenuCapture={handleContextMenu}
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        {target?.kind === "event"
          ? renderEventMenu(target.occurrence, target.day)
          : target?.kind === "slot"
            ? renderSlotMenu(target.day, target.startMinute)
            : target?.kind === "day"
              ? renderDayMenu(target.day, target.preferAllDay)
              : renderSurfaceMenu()}
      </ContextMenuContent>
    </ContextMenu>
  );
}
