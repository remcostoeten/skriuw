import { memo, useMemo, useRef, useState } from "react";
import { formatClock, occurrencesByDay } from "@skriuw/renderer-core/calendar/layout";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { taskFocusHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { projectTaskRows, taskRowsEqual, type TaskRow } from "@skriuw/renderer-core/tasks/rows";
import { dayHeading } from "@/features/journal/text";
import { buildTaskStatus } from "@/features/tasks/operations";
import { createTaskWriter } from "@/features/tasks/writer";
import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { PlusIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";
import { agendaDayCount, agendaTasksByDay, joinAgendaSpans, type AgendaTask } from "./agenda-rows";
import { dotClass } from "./colors";
import { deviceZone, useCalendarOccurrences, useRangeCalendars } from "./ranges";
import type { CalendarActions } from "./week-grid";

const PLAIN_DATE = localDateFormat({ month: "long", day: "numeric", year: "numeric" }, "en");

const SHORT_DATE = localDateFormat({ month: "short", day: "numeric" }, "en");

type EventRow = {
  key: string;
  occurrence: EventOccurrence;
  label: string;
  span: string | null;
};

type PendingTask = { version: number; done: boolean };

type AgendaProps = Pick<CalendarActions, "onOpen" | "onCreate"> & {
  store: RendererStore;
  date: DateKey;
  today: DateKey;
  days?: number;
  selectedKey: string | null;
};

function shortDate(day: DateKey): string {
  return SHORT_DATE().format(new Date(`${day}T12:00:00`));
}

export const AgendaList = memo(function AgendaList({
  store,
  date,
  today,
  days = 56,
  selectedKey,
  onOpen,
  onCreate,
}: AgendaProps) {
  const t = useT();
  const dayList = useMemo(
    () => Array.from({ length: days }, (_, offset) => shiftDay(date, offset)),
    [date, days],
  );
  const end = shiftDay(date, days);
  const occurrences = useCalendarOccurrences(store, date, end);
  const calendars = useRangeCalendars();
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const zone = useMemo(() => deviceZone(), []);
  const taskRows = useRendererSelector(store, projectTaskRows, taskRowsEqual);
  const writer = useMemo(
    () => createTaskWriter(store, { flush: flushPendingWork, commit: commitOperations }),
    [store],
  );
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(new Map());
  const pendingTasks = useRef(new Map<string, PendingTask>());
  const agendaRef = useRef<HTMLDivElement>(null);
  const tasksByDay = useMemo(
    () => agendaTasksByDay(taskRows, date, end, today, pending),
    [taskRows, date, end, today, pending],
  );
  const groups = useMemo(() => {
    const spans = joinAgendaSpans(occurrences, zone);
    const single = new Set<string>();
    const spansByDay = new Map<DateKey, EventRow[]>();
    for (const span of spans) {
      if (span.first === span.last || days === 1) {
        single.add(span.occurrence.key);
        continue;
      }
      if (span.last < date) continue;
      const shown = span.first < date ? date : span.first;
      const total = agendaDayCount(span.first, span.last);
      const row: EventRow = {
        key: span.occurrence.key,
        occurrence: span.occurrence,
        label: t("calendar.untilDate", { date: shortDate(span.last) }),
        span:
          span.first < date
            ? t("calendar.dayOfTotal", { day: agendaDayCount(span.first, date), total })
            : t("calendar.totalDays", { total }),
      };
      const bucket = spansByDay.get(shown);
      if (bucket) bucket.push(row);
      else spansByDay.set(shown, [row]);
    }
    const byDay = occurrencesByDay(
      occurrences.filter(
        (occurrence) =>
          single.has(occurrence.key) ||
          days === 1 ||
          occurrence.start.kind !== "date" ||
          occurrence.end.kind !== "date",
      ),
      dayList,
      zone,
    );
    const found: { day: DateKey; rows: EventRow[]; tasks: AgendaTask[] }[] = [];
    for (const day of dayList) {
      const bucket = byDay.get(day);
      const spanRows = spansByDay.get(day) ?? [];
      const tasks = tasksByDay.get(day) ?? [];
      const allDay = bucket?.allDay ?? [];
      const timed = bucket?.timed ?? [];
      if (
        spanRows.length === 0 &&
        allDay.length === 0 &&
        timed.length === 0 &&
        tasks.length === 0
      ) {
        continue;
      }
      found.push({
        day,
        tasks,
        rows: [
          ...spanRows,
          ...allDay.map((occurrence) => ({
            key: occurrence.key,
            occurrence,
            label: t("calendar.allDay"),
            span: null,
          })),
          ...[...timed]
            .sort((left, right) => left.startMinute - right.startMinute)
            .map((placed) => ({
              key: placed.occurrence.key,
              occurrence: placed.occurrence,
              label: `${formatClock(placed.startMinute)}–${formatClock(placed.endMinute)}`,
              span: null,
            })),
        ],
      });
    }
    return found;
  }, [date, dayList, days, occurrences, tasksByDay, zone, t]);

  function toggleTask(row: TaskRow, input: HTMLInputElement): void {
    const previous = pendingTasks.current.get(row.id);
    const done = !(previous?.done ?? row.done);
    const version = (previous?.version ?? 0) + 1;
    pendingTasks.current.set(row.id, { version, done });
    setPending((current) => new Map(current).set(row.id, done));
    const controls = Array.from(
      agendaRef.current?.querySelectorAll<HTMLElement>("input[data-agenda-task-id], button, a") ??
        [],
    );
    const inputIndex = controls.indexOf(input);
    const fallbackFocus = controls[inputIndex + 1] ?? controls[inputIndex - 1] ?? agendaRef.current;
    void writer
      .write(() => buildTaskStatus(store.getState(), row.id, done ? "done" : "todo", Date.now()), {
        readsDocument: true,
      })
      .then(async (outcome) => {
        if (outcome.status === "refused") {
          showToast({ message: outcome.message });
          return;
        }
        await outcome.committed;
        if (
          done &&
          row.dueDate !== null &&
          row.dueDate < today &&
          pendingTasks.current.get(row.id)?.version === version
        ) {
          requestAnimationFrame(() => {
            if (input.isConnected) return;
            const completedInput = agendaRef.current?.querySelector<HTMLInputElement>(
              `[data-agenda-task-id="${CSS.escape(row.id)}"]`,
            );
            const target =
              completedInput ?? (fallbackFocus?.isConnected ? fallbackFocus : agendaRef.current);
            target?.focus({ preventScroll: true });
          });
        }
      })
      .catch((error: unknown) => {
        console.error("task write rejected", error);
        showToast({ message: t("calendar.saveTaskFailed") });
      })
      .finally(() => {
        if (pendingTasks.current.get(row.id)?.version !== version) return;
        pendingTasks.current.delete(row.id);
        setPending((current) => {
          const next = new Map(current);
          next.delete(row.id);
          return next;
        });
      });
  }

  return (
    <div
      ref={agendaRef}
      tabIndex={-1}
      data-calendar-day={date}
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest("button, a, input")) {
          onCreate({ day: date, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 });
        }
      }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
    >
      {groups.length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-6 text-[13px] text-theme-secondary">
          <span>
            {days === 1
              ? t("calendar.nothingThisDay")
              : t("calendar.nothingNextWeeks", { count: Math.round(days / 7) })}
          </span>
          <button
            type="button"
            onClick={() =>
              onCreate({ day: date, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 })
            }
            className="cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-1 text-[12px] text-foreground transition-colors duration-75 hover:bg-theme-hover"
          >
            {t("calendar.newEvent")}
          </button>
        </div>
      ) : null}
      {groups.map((group) => (
        <section
          key={group.day}
          data-calendar-day={group.day}
          className="group/section mb-3 max-w-[44rem]"
        >
          {days === 1 ? null : (
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 className="m-0 flex items-baseline gap-2 text-[12.5px] font-[560] text-foreground">
                <span className={cn(group.day === today && "text-accent-ink")}>
                  {dayHeading(group.day, today)}
                </span>
                <span className="font-normal text-theme-secondary">
                  {PLAIN_DATE().format(new Date(`${group.day}T12:00:00`))}
                </span>
              </h3>
              <button
                type="button"
                tabIndex={-1}
                aria-label={t("calendar.newEventOn", { day: group.day })}
                onClick={() =>
                  onCreate({ day: group.day, hour: 9, startMinute: 9 * 60, endMinute: 10 * 60 })
                }
                className="flex size-5 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary pointer-fine:opacity-0 transition-[opacity,background-color,color] duration-75 pointer-fine:group-hover/section:opacity-100 hover:bg-theme-hover hover:text-foreground pointer-fine:focus-visible:opacity-100"
              >
                <PlusIcon size={12} />
              </button>
            </div>
          )}
          <ul className="m-0 list-none p-0">
            {group.rows.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  data-event-key={row.occurrence.key}
                  data-calendar-day={group.day}
                  onClick={() => onOpen(row.occurrence)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] transition-[background-color] duration-75 ease-out hover:bg-theme-hover",
                    selectedKey === row.occurrence.key && "bg-theme-active",
                  )}
                >
                  <span
                    className={cn(
                      "mx-0.5 size-2 shrink-0 rounded-full",
                      dotClass(colors.get(row.occurrence.calendarId)),
                    )}
                  />
                  <span className="w-24 shrink-0 tabular-nums text-theme-secondary">
                    {row.label}
                  </span>
                  <span className="truncate text-foreground">
                    {row.occurrence.title || t("calendar.untitledEvent")}
                  </span>
                  {row.occurrence.location ? (
                    <span className="truncate text-theme-secondary">{row.occurrence.location}</span>
                  ) : null}
                  {row.span ? (
                    <span className="ml-auto shrink-0 tabular-nums text-[12px] text-theme-secondary">
                      {row.span}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
            {group.tasks.map(({ row: task, overdue }) => {
              const done = pending.get(task.id) ?? task.done;
              const title = task.title || t("calendar.untitledTask");
              return (
                <li
                  key={`task-${task.id}`}
                  className="flex items-center gap-3 rounded-md px-2 py-1.5 text-[13px] transition-[background-color] duration-75 ease-out hover:bg-theme-hover"
                >
                  <label className="flex size-4 shrink-0 items-center justify-center pointer-coarse:size-11">
                    <input
                      type="checkbox"
                      data-agenda-task-id={task.id}
                      checked={done}
                      aria-label={t(done ? "calendar.markNotDone" : "calendar.markDone", {
                        title,
                      })}
                      onChange={(event) => toggleTask(task, event.currentTarget)}
                      className="m-0 size-3 cursor-pointer accent-current text-theme-secondary pointer-coarse:size-5"
                    />
                  </label>
                  <span
                    className={cn(
                      "w-24 shrink-0 tabular-nums",
                      overdue ? "text-destructive" : "text-theme-secondary",
                    )}
                  >
                    {overdue && task.dueDate
                      ? t("calendar.dueShort", { date: shortDate(task.dueDate) })
                      : t("calendar.task")}
                  </span>
                  <a
                    href={taskFocusHash(task.id)}
                    className={cn(
                      "truncate text-foreground no-underline hover:underline",
                      done && "text-theme-secondary line-through",
                    )}
                  >
                    {title}
                  </a>
                  {task.noteTitle ? (
                    <span className="truncate text-theme-secondary">{task.noteTitle}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
});
