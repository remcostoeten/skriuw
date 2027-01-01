import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import {
  formatClock,
  occurrencesByDay,
  snapMinute,
  type PlacedOccurrence,
} from "@skriuw/renderer-core/calendar/layout";
import type { OccurrenceMoveChange } from "@skriuw/renderer-core/calendar/editing";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { cn } from "@skriuw/shared/helpers/cn";
import { CALENDAR_HOUR_PX } from "./calendar-context-menu";
import { chipClass, inkClass } from "./colors";
import type { NewEventRequest } from "./panel-controller";
import { calendarRanges, deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import { useT } from "@/shared/i18n/use-t";
import { localDateFormat } from "@/shared/i18n/format";

export type CalendarActions = {
  onOpen: (occurrence: EventOccurrence) => void;
  onCreate: (request: NewEventRequest) => void;
  onMoveEvent: (occurrence: EventOccurrence, change: OccurrenceMoveChange) => Promise<boolean>;
};

export type CalendarDraftPreview = {
  day: string;
  endDay: string;
  allDay: boolean;
  startMinute: number;
  endMinute: number;
};

type Props = CalendarActions & {
  store: RendererStore;
  days: readonly DateKey[];
  today: DateKey;
  selectedKey: string | null;
  draftPreview?: CalendarDraftPreview | null;
  showHeader?: boolean;
};

type DragPreview =
  | {
      kind: "create-timed";
      day: DateKey;
      endDay: DateKey;
      startMinute: number;
      endMinute: number;
    }
  | {
      kind: "create-allday";
      startDay: DateKey;
      endDay: DateKey;
    }
  | {
      kind: "move" | "resize";
      occurrence: EventOccurrence;
      day: DateKey;
      startMinute: number;
      endMinute: number;
    };

type ActivePointerDrag =
  | {
      kind: "create-timed";
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      anchorDay: DateKey;
      day: DateKey;
      endDay: DateKey;
      anchorMinute: number;
      startMinute: number;
      endMinute: number;
    }
  | {
      kind: "create-allday";
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      anchorDay: DateKey;
      startDay: DateKey;
      endDay: DateKey;
    }
  | {
      kind: "move";
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      occurrence: EventOccurrence;
      originDay: DateKey;
      originStartMinute: number;
      duration: number;
      grabOffsetMinute: number;
      day: DateKey;
      startMinute: number;
      endMinute: number;
    }
  | {
      kind: "resize-start" | "resize-end";
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      occurrence: EventOccurrence;
      day: DateKey;
      originStartMinute: number;
      originEndMinute: number;
      startMinute: number;
      endMinute: number;
    };

type PendingMove = {
  day: DateKey;
  startMinute: number;
  endMinute: number;
};

const HOUR_PX = CALENDAR_HOUR_PX;
const DRAG_THRESHOLD_PX = 5;
const SNAP_MINUTES = 15;
const MIN_DURATION_MINUTES = 15;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const WEEKDAY = localDateFormat({ weekday: "short" }, "en");
const HALF_HOUR_BACKGROUND = {
  backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX / 2 - 1}px, hsl(var(--border) / 0.25) ${HOUR_PX / 2 - 1}px, hsl(var(--border) / 0.25) ${HOUR_PX / 2}px, transparent ${HOUR_PX / 2}px, transparent ${HOUR_PX}px)`,
};

function weekdayOf(day: DateKey): string {
  return WEEKDAY().format(new Date(`${day}T12:00:00`));
}

function currentMinute(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

const NowLine = memo(function NowLine() {
  const [minute, setMinute] = useState(currentMinute);
  useEffect(() => {
    const timer = window.setInterval(() => setMinute(currentMinute()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
      style={{ top: (minute / 60) * HOUR_PX }}
    >
      <span className="-ml-1 size-2 rounded-full bg-destructive" />
      <span className="h-px flex-1 bg-destructive" />
    </div>
  );
});

/**
 * Memoized per-day hour slots: keyed solely by `day`, so dragging, opening the
 * side panel, or updating occurrences never re-renders the 168 slot buttons.
 */
const HourSlotGrid = memo(function HourSlotGrid({ day }: { day: DateKey }) {
  const t = useT();
  return (
    <>
      {HOURS.map((hour) => (
        <button
          key={hour}
          type="button"
          tabIndex={-1}
          data-calendar-slot=""
          data-day={day}
          data-hour={hour}
          aria-label={t("calendar.newEventOnAt", { day, time: formatClock(hour * 60) })}
          className="absolute inset-x-0 cursor-pointer border-0 border-t border-border/50 bg-transparent transition-[background-color] duration-75 ease-out hover:bg-theme-hover/50"
          style={{ top: hour * HOUR_PX, height: HOUR_PX }}
        />
      ))}
    </>
  );
});

function useColors(): Map<string, string> {
  const calendars = useRangeCalendars();
  return useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
}

function minuteFromPointerY(clientY: number, gridEl: HTMLElement): number {
  const rect = gridEl.getBoundingClientRect();
  const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
  return (y / HOUR_PX) * 60;
}

function dayFromPointerX(
  clientX: number,
  gridEl: HTMLElement,
  days: readonly DateKey[],
  fallback: DateKey,
): DateKey {
  if (days.length <= 1) return days[0] ?? fallback;
  const cols = gridEl.querySelectorAll<HTMLElement>("[data-calendar-column]");
  if (cols.length === 0) return fallback;
  const firstRect = cols[0]!.getBoundingClientRect();
  const lastRect = cols[cols.length - 1]!.getBoundingClientRect();
  const totalWidth = lastRect.right - firstRect.left;
  if (totalWidth <= 0) return fallback;
  const ratio = (clientX - firstRect.left) / totalWidth;
  const index = Math.max(0, Math.min(days.length - 1, Math.floor(ratio * days.length)));
  return days[index] ?? fallback;
}

function sameDragPreview(left: DragPreview | null, right: DragPreview | null): boolean {
  if (left === right) return true;
  if (left === null || right === null || left.kind !== right.kind) return false;
  if (left.kind === "create-allday" && right.kind === "create-allday") {
    return left.startDay === right.startDay && left.endDay === right.endDay;
  }
  if (
    left.kind === "create-timed" &&
    right.kind === "create-timed" &&
    left.endDay !== right.endDay
  ) {
    return false;
  }
  if (left.kind !== "create-allday" && right.kind !== "create-allday") {
    return (
      left.day === right.day &&
      left.startMinute === right.startMinute &&
      left.endMinute === right.endMinute
    );
  }
  return false;
}

export const WeekGrid = memo(function WeekGrid({
  store,
  days,
  today,
  selectedKey,
  draftPreview = null,
  onOpen,
  onCreate,
  onMoveEvent,
  showHeader = true,
}: Props) {
  const t = useT();
  const first = days[0] ?? today;
  const last = days[days.length - 1] ?? today;
  const occurrences = useCalendarOccurrences(store, first, shiftDay(last, 1));
  const colors = useColors();
  const zone = useMemo(() => deviceZone(), []);
  const scroller = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<ActivePointerDrag | null>(null);
  const suppressClickRef = useRef(false);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [pendingMoves, setPendingMoves] = useState<Record<string, PendingMove>>({});

  // Clear optimistic pending move snapshots once fresh occurrences arrive from SQLite/sync.
  const rangesVersion = useSyncExternalStore(calendarRanges.subscribe, calendarRanges.version);
  useEffect(() => {
    setPendingMoves((current) => (Object.keys(current).length === 0 ? current : {}));
  }, [rangesVersion]);

  const byDay = useMemo(() => occurrencesByDay(occurrences, days, zone), [days, occurrences, zone]);

  const columns = useMemo(() => {
    const hasPending = Object.keys(pendingMoves).length > 0;
    return days.map((day) => {
      const base = byDay.get(day) ?? { allDay: [], timed: [] };
      if (!hasPending) return { day, ...base };
      const timed: PlacedOccurrence[] = [];
      for (const placed of base.timed) {
        const pending = pendingMoves[placed.occurrence.key];
        if (!pending) {
          timed.push(placed);
        } else if (pending.day === day) {
          timed.push({
            ...placed,
            startMinute: pending.startMinute,
            endMinute: pending.endMinute,
          });
        }
      }
      for (const [key, pending] of Object.entries(pendingMoves)) {
        if (pending.day !== day) continue;
        if (timed.some((item) => item.occurrence.key === key)) continue;
        const occurrence = occurrences.find((item) => item.key === key);
        if (occurrence) {
          timed.push({
            occurrence,
            startMinute: pending.startMinute,
            endMinute: pending.endMinute,
            column: 0,
            columns: 1,
          });
        }
      }
      return { day, allDay: base.allDay, timed };
    });
  }, [byDay, days, occurrences, pendingMoves]);

  const hasAllDay =
    columns.some((column) => column.allDay.length > 0) ||
    (draftPreview !== null &&
      draftPreview.allDay &&
      days.some((day) => day >= draftPreview.day && day <= draftPreview.endDay)) ||
    dragPreview?.kind === "create-allday";

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR_PX * 7.5;
  }, []);

  const updatePreview = useCallback((next: DragPreview | null) => {
    setDragPreview((current) => (sameDragPreview(current, next) ? current : next));
  }, []);

  const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

  const detachWindowListeners = useCallback(() => {
    cleanupWindowListenersRef.current?.();
    cleanupWindowListenersRef.current = null;
  }, []);

  const cancelDrag = useCallback(() => {
    detachWindowListeners();
    dragRef.current = null;
    updatePreview(null);
  }, [detachWindowListeners, updatePreview]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape" && dragRef.current !== null) {
        event.preventDefault();
        cancelDrag();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      detachWindowListeners();
    };
  }, [cancelDrag, detachWindowListeners]);

  function markClickSuppressed(): void {
    suppressClickRef.current = true;
    window.requestAnimationFrame(() => {
      suppressClickRef.current = false;
    });
  }

  function startPointerTracking(drag: ActivePointerDrag): void {
    detachWindowListeners();
    dragRef.current = drag;

    function onWindowMove(event: PointerEvent): void {
      const current = dragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.active) {
        if (
          Math.hypot(event.clientX - current.startX, event.clientY - current.startY) <
          DRAG_THRESHOLD_PX
        ) {
          return;
        }
        current.active = true;
      }

      if (current.kind === "create-allday") {
        const target = document.elementFromPoint(
          event.clientX,
          event.clientY,
        ) as HTMLElement | null;
        const dayAttr =
          target?.closest<HTMLElement>("[data-calendar-allday]")?.dataset.calendarAllday ??
          target?.closest<HTMLElement>("[data-calendar-day]")?.dataset.calendarDay;
        if (dayAttr && days.includes(dayAttr as DateKey)) {
          const hovered = dayAttr as DateKey;
          current.startDay = hovered < current.anchorDay ? hovered : current.anchorDay;
          current.endDay = hovered > current.anchorDay ? hovered : current.anchorDay;
        }
        updatePreview({
          kind: "create-allday",
          startDay: current.startDay,
          endDay: current.endDay,
        });
        return;
      }

      const gridEl = gridRef.current;
      if (!gridEl) return;
      const pointerMinute = minuteFromPointerY(event.clientY, gridEl);

      if (current.kind === "create-timed") {
        const snapped = snapMinute(pointerMinute, SNAP_MINUTES);
        const startMinute = Math.min(current.anchorMinute, snapped);
        const endMinute = Math.max(
          startMinute + MIN_DURATION_MINUTES,
          Math.max(current.anchorMinute + SNAP_MINUTES, snapped),
        );
        current.startMinute = Math.max(0, startMinute);
        current.endMinute = Math.min(1440, endMinute);
        const hovered = dayFromPointerX(event.clientX, gridEl, days, current.anchorDay);
        current.day = hovered < current.anchorDay ? hovered : current.anchorDay;
        current.endDay = hovered > current.anchorDay ? hovered : current.anchorDay;
        updatePreview({
          kind: "create-timed",
          day: current.day,
          endDay: current.endDay,
          startMinute: current.startMinute,
          endMinute: current.endMinute,
        });
        return;
      }

      if (current.kind === "move") {
        const targetDay = dayFromPointerX(event.clientX, gridEl, days, current.originDay);
        const snappedStart = snapMinute(pointerMinute - current.grabOffsetMinute, SNAP_MINUTES);
        const clampedStart = Math.max(0, Math.min(1440 - MIN_DURATION_MINUTES, snappedStart));
        const clampedEnd = Math.min(1440, clampedStart + current.duration);
        current.day = targetDay;
        current.startMinute = clampedStart;
        current.endMinute = Math.max(clampedStart + MIN_DURATION_MINUTES, clampedEnd);
        updatePreview({
          kind: "move",
          occurrence: current.occurrence,
          day: current.day,
          startMinute: current.startMinute,
          endMinute: current.endMinute,
        });
        return;
      }

      if (current.kind === "resize-end") {
        const snappedEnd = snapMinute(pointerMinute, SNAP_MINUTES);
        current.endMinute = Math.max(
          current.originStartMinute + MIN_DURATION_MINUTES,
          Math.min(1440, snappedEnd),
        );
        updatePreview({
          kind: "resize",
          occurrence: current.occurrence,
          day: current.day,
          startMinute: current.startMinute,
          endMinute: current.endMinute,
        });
        return;
      }

      const snappedStart = snapMinute(pointerMinute, SNAP_MINUTES);
      current.startMinute = Math.max(
        0,
        Math.min(current.originEndMinute - MIN_DURATION_MINUTES, snappedStart),
      );
      updatePreview({
        kind: "resize",
        occurrence: current.occurrence,
        day: current.day,
        startMinute: current.startMinute,
        endMinute: current.endMinute,
      });
    }

    function onWindowUp(event: PointerEvent): void {
      const current = dragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      detachWindowListeners();
      dragRef.current = null;
      updatePreview(null);
      if (!current.active) return;

      markClickSuppressed();

      if (current.kind === "create-timed") {
        const repeatDays = days.indexOf(current.endDay) - days.indexOf(current.day) + 1;
        onCreate({
          day: current.day,
          startMinute: current.startMinute,
          endMinute: current.endMinute,
          allDay: false,
          ...(repeatDays > 1 ? { repeatDays } : {}),
        });
        return;
      }

      if (current.kind === "create-allday") {
        onCreate({
          day: current.startDay,
          endDay: current.endDay,
          hour: null,
          allDay: true,
        });
        return;
      }

      const changed =
        current.kind === "move"
          ? current.day !== current.originDay || current.startMinute !== current.originStartMinute
          : current.startMinute !== current.originStartMinute ||
            current.endMinute !== current.originEndMinute;
      if (!changed) return;

      const occurrence = current.occurrence;
      const target: PendingMove = {
        day: current.day,
        startMinute: current.startMinute,
        endMinute: current.endMinute,
      };
      setPendingMoves((prev) => ({ ...prev, [occurrence.key]: target }));
      void onMoveEvent(occurrence, {
        kind: "timed",
        day: current.day,
        startMinute: current.startMinute,
        endMinute: current.endMinute,
      }).then((ok) => {
        if (!ok) {
          setPendingMoves((prev) => {
            const next = { ...prev };
            delete next[occurrence.key];
            return next;
          });
        }
      });
    }

    function onWindowCancel(event: PointerEvent): void {
      if (dragRef.current?.pointerId === event.pointerId) cancelDrag();
    }

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowCancel);
    cleanupWindowListenersRef.current = () => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowCancel);
    };
  }

  function handleSlotPointerDown(event: ReactPointerEvent<HTMLDivElement>, day: DateKey): void {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const origin = event.target as HTMLElement | null;
    if (!origin?.closest("[data-calendar-slot]")) return;
    const gridEl = gridRef.current;
    if (!gridEl) return;
    const rawMinute = minuteFromPointerY(event.clientY, gridEl);
    const anchor = Math.min(1425, Math.floor(rawMinute / SNAP_MINUTES) * SNAP_MINUTES);
    startPointerTracking({
      kind: "create-timed",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      anchorDay: day,
      day,
      endDay: day,
      anchorMinute: anchor,
      startMinute: anchor,
      endMinute: Math.min(1440, anchor + SNAP_MINUTES),
    });
  }

  function handleEventPointerDown(
    event: ReactPointerEvent<HTMLElement>,
    placed: PlacedOccurrence,
    day: DateKey,
    mode: "move" | "resize-start" | "resize-end",
  ): void {
    if (event.button !== 0 || event.pointerType === "touch" || !placed.occurrence.editable) return;
    event.stopPropagation();
    const gridEl = gridRef.current;
    if (!gridEl) return;
    const pointerMinute = minuteFromPointerY(event.clientY, gridEl);
    const duration = Math.max(MIN_DURATION_MINUTES, placed.endMinute - placed.startMinute);
    if (mode === "move") {
      startPointerTracking({
        kind: "move",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        occurrence: placed.occurrence,
        originDay: day,
        originStartMinute: placed.startMinute,
        duration,
        grabOffsetMinute: Math.max(0, Math.min(duration, pointerMinute - placed.startMinute)),
        day,
        startMinute: placed.startMinute,
        endMinute: placed.startMinute + duration,
      });
    } else {
      startPointerTracking({
        kind: mode,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
        occurrence: placed.occurrence,
        day,
        originStartMinute: placed.startMinute,
        originEndMinute: placed.endMinute,
        startMinute: placed.startMinute,
        endMinute: placed.endMinute,
      });
    }
  }

  function handleAllDayPointerDown(event: ReactPointerEvent<HTMLElement>, day: DateKey): void {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const origin = event.target as HTMLElement | null;
    if (origin?.closest("[data-event-key]")) return;
    startPointerTracking({
      kind: "create-allday",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      anchorDay: day,
      startDay: day,
      endDay: day,
    });
  }

  function handleColumnClick(event: ReactMouseEvent<HTMLDivElement>, day: DateKey): void {
    if (suppressClickRef.current) return;
    const slotEl = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-calendar-slot]",
    );
    if (!slotEl) return;
    const hour = Number(slotEl.dataset.hour ?? "9");
    onCreate({ day, hour, startMinute: hour * 60, endMinute: (hour + 1) * 60, allDay: false });
  }

  function handleAllDayClick(day: DateKey): void {
    if (suppressClickRef.current) return;
    onCreate({ day, hour: null, allDay: true });
  }

  const template = useMemo(
    () => ({ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` }),
    [days.length],
  );

  const draggingKey =
    dragPreview && (dragPreview.kind === "move" || dragPreview.kind === "resize")
      ? dragPreview.occurrence.key
      : null;

  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col select-none", dragPreview && "cursor-grabbing")}
    >
      {showHeader ? (
        <div className="grid border-b border-border" style={template}>
          <div />
          {days.map((day) => {
            const highlighted =
              dragPreview?.kind === "create-allday" &&
              day >= dragPreview.startDay &&
              day <= dragPreview.endDay;
            return (
              <button
                key={day}
                type="button"
                data-calendar-allday={day}
                data-calendar-day={day}
                onPointerDown={(event) => handleAllDayPointerDown(event, day)}
                onClick={() => handleAllDayClick(day)}
                aria-label={t("calendar.newAllDayEventOn", { day })}
                className={cn(
                  "flex cursor-pointer items-baseline gap-1.5 border-0 border-l border-border bg-transparent px-2 py-1.5 text-left text-[12px] text-theme-secondary transition-[background-color] duration-75 ease-out hover:bg-theme-hover",
                  highlighted && "bg-accent-ink/15",
                )}
              >
                <span>{weekdayOf(day)}</span>
                <span
                  className={cn(
                    "text-[15px] font-[560] tabular-nums",
                    day === today ? "text-accent-ink" : "text-foreground",
                  )}
                >
                  {Number(day.slice(8))}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {hasAllDay ? (
        <div className="grid border-b border-border" style={template}>
          <div className="px-1.5 py-1 text-[10.5px] text-theme-secondary">
            {t("calendar.allDayShort")}
          </div>
          {columns.map((column) => {
            const inDragRange =
              dragPreview?.kind === "create-allday" &&
              column.day >= dragPreview.startDay &&
              column.day <= dragPreview.endDay;
            const inDraftRange =
              draftPreview !== null &&
              draftPreview.allDay &&
              column.day >= draftPreview.day &&
              column.day <= draftPreview.endDay;
            return (
              <div
                key={column.day}
                data-calendar-allday={column.day}
                data-calendar-day={column.day}
                onPointerDown={(event) => handleAllDayPointerDown(event, column.day)}
                onDoubleClick={(event) => {
                  if (!(event.target as HTMLElement).closest("button")) {
                    handleAllDayClick(column.day);
                  }
                }}
                className={cn(
                  "flex min-w-0 flex-col gap-0.5 border-l border-border p-0.5 transition-[background-color] duration-75 ease-out hover:bg-theme-hover/35",
                  inDragRange && "bg-accent-ink/15",
                )}
              >
                {column.allDay.map((occurrence) => (
                  <button
                    key={occurrence.key}
                    type="button"
                    data-compact-control=""
                    data-event-key={occurrence.key}
                    data-calendar-day={column.day}
                    onClick={() => onOpen(occurrence)}
                    className={cn(
                      "cursor-pointer truncate rounded-md px-1.5 py-0.5 text-left text-[11.5px] font-[560] transition-[background-color,box-shadow] duration-75 ease-out",
                      chipClass(colors.get(occurrence.calendarId)),
                      selectedKey === occurrence.key && "ring-1 ring-foreground/40",
                    )}
                  >
                    {occurrence.title || t("calendar.untitledEvent")}
                  </button>
                ))}
                {inDragRange || inDraftRange ? (
                  <div className="pointer-events-none truncate rounded-[5px] border border-dashed border-accent-ink bg-accent-ink/15 px-1.5 py-0.5 text-[11px] font-medium text-accent-ink">
                    {t("calendar.newAllDayEvent")}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div ref={gridRef} className="relative grid" style={{ ...template, height: HOUR_PX * 24 }}>
          <div className="relative">
            {HOURS.slice(1).map((hour) => (
              <span
                key={hour}
                className="absolute right-1.5 -translate-y-1/2 text-[10.5px] tabular-nums text-theme-secondary"
                style={{ top: hour * HOUR_PX }}
              >
                {formatClock(hour * 60)}
              </span>
            ))}
          </div>
          {columns.map((column) => {
            const activeColumnDrag =
              dragPreview === null || dragPreview.kind === "create-allday"
                ? null
                : dragPreview.kind === "create-timed"
                  ? column.day >= dragPreview.day && column.day <= dragPreview.endDay
                    ? dragPreview
                    : null
                  : dragPreview.day === column.day
                    ? dragPreview
                    : null;
            const activeColumnDraft =
              draftPreview !== null && !draftPreview.allDay && draftPreview.day === column.day
                ? draftPreview
                : null;
            return (
              <div
                key={column.day}
                data-calendar-column=""
                data-calendar-day={column.day}
                onPointerDown={(event) => handleSlotPointerDown(event, column.day)}
                onClick={(event) => handleColumnClick(event, column.day)}
                className="relative border-l border-border [contain:layout_style]"
                style={HALF_HOUR_BACKGROUND}
              >
                <HourSlotGrid day={column.day} />
                {column.day === today ? <NowLine /> : null}
                {column.timed.map((placed) => {
                  const height = Math.max(
                    ((placed.endMinute - placed.startMinute) / 60) * HOUR_PX,
                    18,
                  );
                  const isBeingDragged = draggingKey === placed.occurrence.key;
                  const editable = placed.occurrence.editable;
                  return (
                    <button
                      key={placed.occurrence.key}
                      type="button"
                      data-compact-control=""
                      data-event-key={placed.occurrence.key}
                      data-calendar-day={column.day}
                      onPointerDown={(event) =>
                        handleEventPointerDown(event, placed, column.day, "move")
                      }
                      onClick={(event) => {
                        event.stopPropagation();
                        if (!suppressClickRef.current) onOpen(placed.occurrence);
                      }}
                      className={cn(
                        "group/event absolute z-10 flex flex-col gap-px overflow-hidden rounded-md px-2 py-1 text-left text-[11.5px] leading-tight transition-[background-color,opacity,box-shadow] duration-75 ease-out",
                        editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                        chipClass(colors.get(placed.occurrence.calendarId)),
                        placed.occurrence.status === "tentative" && "opacity-70",
                        isBeingDragged && "opacity-30",
                        selectedKey === placed.occurrence.key && "ring-1 ring-foreground/40",
                      )}
                      style={{
                        top: (placed.startMinute / 60) * HOUR_PX,
                        height,
                        left: `calc(${(placed.column / placed.columns) * 100}% + 1px)`,
                        width: `calc(${100 / placed.columns}% - 3px)`,
                      }}
                    >
                      {editable ? (
                        <span
                          aria-hidden
                          onPointerDown={(event) =>
                            handleEventPointerDown(event, placed, column.day, "resize-start")
                          }
                          onClick={(event) => event.stopPropagation()}
                          className="absolute inset-x-0 top-0 z-20 flex h-1.5 cursor-ns-resize items-center justify-center"
                        >
                          <span className="h-[2px] w-6 rounded-full bg-foreground/40 opacity-0 transition-opacity duration-75 group-hover/event:opacity-100" />
                        </span>
                      ) : null}
                      <span className="truncate font-[560]">
                        {placed.occurrence.title || t("calendar.untitledEvent")}
                      </span>
                      {height >= 32 ? (
                        <span
                          className={cn(
                            "truncate text-[11px] tabular-nums",
                            inkClass(colors.get(placed.occurrence.calendarId)),
                          )}
                        >
                          {formatClock(placed.startMinute)}–{formatClock(placed.endMinute)}
                        </span>
                      ) : null}
                      {editable ? (
                        <span
                          aria-hidden
                          onPointerDown={(event) =>
                            handleEventPointerDown(event, placed, column.day, "resize-end")
                          }
                          onClick={(event) => event.stopPropagation()}
                          className="absolute inset-x-0 bottom-0 z-20 flex h-1.5 cursor-ns-resize items-center justify-center"
                        >
                          <span className="h-[2px] w-6 rounded-full bg-foreground/40 opacity-0 transition-opacity duration-75 group-hover/event:opacity-100" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                {activeColumnDraft && activeColumnDrag === null ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-[2px] z-15 flex flex-col overflow-hidden rounded-[5px] border border-dashed border-accent-ink bg-accent-ink/15 px-1.5 py-0.5 text-[11.5px] leading-tight text-accent-ink"
                    style={{
                      top: (activeColumnDraft.startMinute / 60) * HOUR_PX,
                      height: Math.max(
                        ((activeColumnDraft.endMinute - activeColumnDraft.startMinute) / 60) *
                          HOUR_PX,
                        18,
                      ),
                    }}
                  >
                    <span className="truncate font-[560]">{t("calendar.newEvent")}</span>
                    <span className="truncate text-[10.5px] tabular-nums opacity-85">
                      {formatClock(activeColumnDraft.startMinute)}–
                      {formatClock(activeColumnDraft.endMinute)}
                    </span>
                  </div>
                ) : null}
                {activeColumnDrag ? (
                  <div
                    aria-hidden
                    className={cn(
                      "pointer-events-none absolute inset-x-[2px] z-25 flex flex-col overflow-hidden rounded-md px-2 py-1 text-[11.5px] leading-tight shadow-md",
                      activeColumnDrag.kind === "create-timed"
                        ? "border border-accent-ink bg-accent-ink/20 text-accent-ink"
                        : cn(
                            "ring-1 ring-accent-ink/70",
                            chipClass(colors.get(activeColumnDrag.occurrence.calendarId)),
                          ),
                    )}
                    style={{
                      top: (activeColumnDrag.startMinute / 60) * HOUR_PX,
                      height: Math.max(
                        ((activeColumnDrag.endMinute - activeColumnDrag.startMinute) / 60) *
                          HOUR_PX,
                        18,
                      ),
                    }}
                  >
                    <span className="truncate font-[560]">
                      {activeColumnDrag.kind === "create-timed"
                        ? t("calendar.newEvent")
                        : activeColumnDrag.occurrence.title || t("calendar.untitledEvent")}
                    </span>
                    <span className="truncate text-[10.5px] tabular-nums opacity-85">
                      {formatClock(activeColumnDrag.startMinute)}–
                      {formatClock(activeColumnDrag.endMinute)}
                    </span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
