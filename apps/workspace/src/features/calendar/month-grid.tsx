import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { formatClock, occurrencesByDay } from "@skriuw/renderer-core/calendar/layout";
import { monthGrid, monthOfKey, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { sameDateKeySet, selectEntryDateKeys } from "@skriuw/renderer-core/journal/entries";
import { taskFocusHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { projectTaskRows, taskRowsEqual } from "@skriuw/renderer-core/tasks/rows";
import { PlusIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { tasksDueByDay } from "./agenda-rows";
import { chipClass, dotClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import type { CalendarActions, CalendarDraftPreview } from "./week-grid";
import { useT } from "@/shared/i18n/use-t";

type Props = CalendarActions & {
  store: RendererStore;
  date: DateKey;
  today: DateKey;
  selectedKey: string | null;
  draftPreview?: CalendarDraftPreview | null;
  onOpenDay: (day: DateKey) => void;
};

type MonthDragPreview =
  | { kind: "range"; startDay: DateKey; endDay: DateKey }
  | { kind: "move"; occurrence: EventOccurrence; targetDay: DateKey };

type ActiveMonthDrag =
  | {
      kind: "range";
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
      targetDay: DateKey;
    };

const WEEKDAY_KEYS = [
  "calendar.monShort",
  "calendar.tueShort",
  "calendar.wedShort",
  "calendar.thuShort",
  "calendar.friShort",
  "calendar.satShort",
  "calendar.sunShort",
] as const;
const SHOWN = 3;
const DRAG_THRESHOLD_PX = 5;

function samePreview(left: MonthDragPreview | null, right: MonthDragPreview | null): boolean {
  if (left === right) return true;
  if (left === null || right === null || left.kind !== right.kind) return false;
  if (left.kind === "range" && right.kind === "range") {
    return left.startDay === right.startDay && left.endDay === right.endDay;
  }
  if (left.kind === "move" && right.kind === "move") {
    return left.targetDay === right.targetDay && left.occurrence.key === right.occurrence.key;
  }
  return false;
}

export const MonthGrid = memo(function MonthGrid({
  store,
  date,
  today,
  selectedKey,
  draftPreview = null,
  onOpen,
  onCreate,
  onMoveEvent,
  onOpenDay,
}: Props) {
  const t = useT();
  const monthText = date.slice(0, 7);
  const cells = useMemo(() => monthGrid(monthOfKey(`${monthText}-01`)), [monthText]);
  const cellKeys = useMemo(() => cells.map((cell) => cell.key), [cells]);
  const first = cells[0]?.key ?? date;
  const last = cells[cells.length - 1]?.key ?? date;
  const occurrences = useCalendarOccurrences(store, first, shiftDay(last, 1));
  const calendars = useRangeCalendars();
  const entryDates = useRendererSelector(store, selectEntryDateKeys, sameDateKeySet);
  const taskRows = useRendererSelector(store, projectTaskRows, taskRowsEqual);
  const tasksByDay = useMemo(
    () => tasksDueByDay(taskRows, first, shiftDay(last, 1)),
    [taskRows, first, last],
  );
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const zone = useMemo(() => deviceZone(), []);
  const byDay = useMemo(
    () => occurrencesByDay(occurrences, cellKeys, zone),
    [cellKeys, occurrences, zone],
  );

  const dragRef = useRef<ActiveMonthDrag | null>(null);
  const cleanupWindowListenersRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const [dragPreview, setDragPreview] = useState<MonthDragPreview | null>(null);

  const updatePreview = useCallback((next: MonthDragPreview | null) => {
    setDragPreview((current) => (samePreview(current, next) ? current : next));
  }, []);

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

  function startPointerTracking(drag: ActiveMonthDrag): void {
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
      const element = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
      const hoveredAttr = element?.closest<HTMLElement>("[data-calendar-day]")?.dataset.calendarDay;
      if (hoveredAttr && cellKeys.includes(hoveredAttr as DateKey)) {
        const hovered = hoveredAttr as DateKey;
        if (current.kind === "range") {
          current.startDay = hovered < current.anchorDay ? hovered : current.anchorDay;
          current.endDay = hovered > current.anchorDay ? hovered : current.anchorDay;
          updatePreview({ kind: "range", startDay: current.startDay, endDay: current.endDay });
        } else {
          current.targetDay = hovered;
          updatePreview({
            kind: "move",
            occurrence: current.occurrence,
            targetDay: current.targetDay,
          });
        }
      }
    }

    function onWindowUp(event: PointerEvent): void {
      const current = dragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      detachWindowListeners();
      dragRef.current = null;
      updatePreview(null);
      if (!current.active) return;

      markClickSuppressed();
      if (current.kind === "range") {
        onCreate({
          day: current.startDay,
          endDay: current.endDay,
          hour: null,
          allDay: true,
        });
        return;
      }
      if (current.targetDay !== current.originDay) {
        void onMoveEvent(current.occurrence, { kind: "moveToDay", day: current.targetDay });
      }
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

  function handleCellPointerDown(event: ReactPointerEvent<HTMLDivElement>, day: DateKey): void {
    if (event.button !== 0 || event.pointerType === "touch") return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    startPointerTracking({
      kind: "range",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      anchorDay: day,
      startDay: day,
      endDay: day,
    });
  }

  function handleEventPointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    occurrence: EventOccurrence,
    day: DateKey,
  ): void {
    if (event.button !== 0 || event.pointerType === "touch" || !occurrence.editable) return;
    event.stopPropagation();
    startPointerTracking({
      kind: "move",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      occurrence,
      originDay: day,
      targetDay: day,
    });
  }

  function handleCellClick(event: ReactMouseEvent<HTMLDivElement>, day: DateKey): void {
    if (suppressClickRef.current) return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    onCreate({ day, hour: null, allDay: true });
  }

  function handleCellDoubleClick(event: ReactMouseEvent<HTMLDivElement>, day: DateKey): void {
    if ((event.target as HTMLElement).closest("button, a")) return;
    onCreate({ day, hour: null, allDay: true });
  }

  const draggingKey = dragPreview?.kind === "move" ? dragPreview.occurrence.key : null;

  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col select-none", dragPreview && "cursor-grabbing")}
    >
      <div className="grid grid-cols-7 border-b border-border">
        {WEEKDAY_KEYS.map((weekday) => (
          <div key={weekday} className="px-2 py-1.5 text-[11.5px] text-theme-secondary">
            {t(weekday)}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 auto-rows-fr">
        {cells.map((cell) => {
          const day = byDay.get(cell.key);
          const items = [
            ...(day?.allDay.map((occurrence) => ({ occurrence, minute: null as number | null })) ??
              []),
            ...(day?.timed.map((placed) => ({
              occurrence: placed.occurrence,
              minute: placed.startMinute as number | null,
            })) ?? []),
          ];
          const tasks = tasksByDay.get(cell.key) ?? [];
          const shown = items.slice(0, SHOWN);
          const shownTasks = tasks.slice(0, SHOWN - shown.length);
          const more = items.length - shown.length + tasks.length - shownTasks.length;
          const inDragRange =
            dragPreview?.kind === "range" &&
            cell.key >= dragPreview.startDay &&
            cell.key <= dragPreview.endDay;
          const isDropTarget = dragPreview?.kind === "move" && dragPreview.targetDay === cell.key;
          const inDraftRange =
            draftPreview !== null &&
            cell.key >= draftPreview.day &&
            cell.key <= draftPreview.endDay;
          return (
            <div
              key={cell.key}
              data-calendar-day={cell.key}
              onPointerDown={(event) => handleCellPointerDown(event, cell.key)}
              onClick={(event) => handleCellClick(event, cell.key)}
              onDoubleClick={(event) => handleCellDoubleClick(event, cell.key)}
              className={cn(
                "group/cell flex min-h-0 min-w-0 cursor-pointer flex-col gap-0.5 overflow-hidden border-b border-l border-border p-1 transition-[background-color,box-shadow] duration-75 ease-out [contain:layout_style] first:border-l-0 hover:bg-theme-hover/35",
                !cell.inMonth && "bg-theme-hover/25",
                inDragRange && "bg-accent-ink/15",
                isDropTarget && "bg-accent-ink/15 ring-1 ring-inset ring-accent-ink/60",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-compact-control=""
                    onClick={() => onOpenDay(cell.key)}
                    aria-label={t("calendar.openDay", { day: cell.key })}
                    className={cn(
                      "flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[12px] tabular-nums transition-[background-color,color] duration-75 ease-out hover:bg-theme-hover",
                      cell.key === today
                        ? "bg-foreground text-background hover:bg-foreground"
                        : cell.inMonth
                          ? "text-foreground"
                          : "text-theme-secondary",
                    )}
                  >
                    {Number(cell.key.slice(8))}
                  </button>
                  {entryDates.has(cell.key) ? (
                    <span
                      aria-label={t("calendar.journalEntry")}
                      className="size-1.5 rounded-full bg-theme-secondary"
                    />
                  ) : null}
                </div>
                <button
                  type="button"
                  data-compact-control=""
                  tabIndex={-1}
                  aria-label={t("calendar.newEventOn", { day: cell.key })}
                  onClick={() => onCreate({ day: cell.key, hour: null, allDay: true })}
                  className="flex size-5 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary pointer-fine:opacity-0 transition-[opacity,background-color,color] duration-75 ease-out pointer-fine:group-hover/cell:opacity-100 hover:bg-theme-hover hover:text-foreground pointer-fine:focus-visible:opacity-100 max-[720px]:hidden"
                >
                  <PlusIcon size={12} />
                </button>
              </div>
              {shown.map(({ occurrence, minute }) => {
                const isBeingDragged = draggingKey === occurrence.key;
                return (
                  <button
                    key={occurrence.key}
                    type="button"
                    data-compact-control=""
                    data-event-key={occurrence.key}
                    data-calendar-day={cell.key}
                    onPointerDown={(event) => handleEventPointerDown(event, occurrence, cell.key)}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!suppressClickRef.current) onOpen(occurrence);
                    }}
                    className={cn(
                      "flex min-w-0 items-center gap-1 rounded-[5px] border-0 px-1 py-px text-left text-[11px] transition-[background-color,filter,opacity] duration-75 ease-out",
                      occurrence.editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                      minute === null
                        ? cn("font-[560]", chipClass(colors.get(occurrence.calendarId)))
                        : "bg-transparent text-foreground hover:bg-theme-hover",
                      isBeingDragged && "opacity-35",
                      selectedKey === occurrence.key && "ring-1 ring-foreground/40",
                    )}
                  >
                    {minute !== null ? (
                      <>
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            dotClass(colors.get(occurrence.calendarId)),
                          )}
                        />
                        <span className="shrink-0 tabular-nums text-theme-secondary max-[720px]:hidden">
                          {formatClock(minute)}
                        </span>
                      </>
                    ) : null}
                    <span className="truncate">
                      {occurrence.title || t("calendar.untitledEvent")}
                    </span>
                  </button>
                );
              })}
              {shownTasks.map((task) => (
                <a
                  key={task.id}
                  href={taskFocusHash(task.id)}
                  data-compact-control=""
                  className={cn(
                    "flex min-w-0 items-center gap-1 rounded-[5px] px-1 py-px text-[11px] text-foreground no-underline transition-colors duration-75 ease-out hover:bg-theme-hover",
                    task.done && "text-theme-secondary line-through",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0 rounded-[2px] border",
                      !task.done && cell.key < today
                        ? "border-destructive"
                        : "border-theme-secondary",
                      task.done && "bg-theme-secondary",
                    )}
                  />
                  <span className="sr-only">{t("calendar.taskPrefix")} </span>
                  <span className="truncate">{task.title || t("calendar.untitledTask")}</span>
                </a>
              ))}
              {inDraftRange && !inDragRange && !isDropTarget ? (
                <div className="pointer-events-none truncate rounded-[4px] border border-dashed border-accent-ink bg-accent-ink/15 px-1 py-px text-[11px] font-medium text-accent-ink">
                  {t("calendar.newEvent")}
                </div>
              ) : null}
              {isDropTarget && dragPreview?.kind === "move" ? (
                <div
                  className={cn(
                    "pointer-events-none truncate rounded-[5px] px-1 py-px text-[11px] font-[560] opacity-90 shadow-xs",
                    chipClass(colors.get(dragPreview.occurrence.calendarId)),
                  )}
                >
                  {dragPreview.occurrence.title || t("calendar.untitledEvent")}
                </div>
              ) : null}
              {more > 0 ? (
                <button
                  type="button"
                  data-compact-control=""
                  onClick={() => onOpenDay(cell.key)}
                  className="cursor-pointer border-0 bg-transparent px-1 text-left text-[11px] text-theme-secondary transition-colors duration-75 hover:text-foreground"
                >
                  {t("calendar.moreCount", { count: more })}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});
