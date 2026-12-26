import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { parseDateKey, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { longDate } from "@/shared/i18n/dates";
import { localDateFormat } from "@/shared/i18n/format";
import { useT } from "@/shared/i18n/use-t";
import { cn } from "@skriuw/shared/helpers/cn";
import { settingsPress, settingsTransition } from "@/shared/ui/settings-controls";
import type { LedgerRegistry } from "@/shared/ui/settings-ledger";
import {
  COMPLETED_PREVIEW,
  oldestLateness,
  upcomingWeek,
  type TaskGroup,
  type TaskGrouping,
  type TaskRow,
} from "@skriuw/renderer-core/tasks/rows";
import { TaskListItem, type TaskRowActions } from "./task-row";
import { dueLabel } from "@/shared/i18n/task-text";

export type TaskGroupActions = {
  moveOverdueToToday: () => void;
  toggleCompleted: () => void;
  selectDay: (dueDate: DateKey) => void;
  openNote: (noteId: string) => void;
};

type Props = {
  group: TaskGroup;
  grouping: TaskGrouping;
  today: DateKey;
  allRows: readonly TaskRow[];
  registry: LedgerRegistry;
  selectedId: string | null;
  selectedDay: DateKey | null;
  completedOpen: boolean;
  rowLimit: number;
  leaving: ReadonlySet<string>;
  rowActions: TaskRowActions;
  groupActions: TaskGroupActions;
};

const WEEKDAY = localDateFormat({ weekday: "short" }, "en");

const actionClass = cn(
  "-ml-[9px] mt-2.5 inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-[9px] text-xs text-theme-secondary hover:bg-theme-hover hover:text-foreground",
  settingsTransition,
  settingsPress,
);

export function groupDomId(groupId: string): string {
  return `tasks-group-${groupId}`;
}

function Heading({ group, count }: { group: TaskGroup; count: number }) {
  return (
    <h2
      id={`${groupDomId(group.id)}-title`}
      className="m-0 flex items-baseline gap-[7px] text-[13px] font-medium tracking-[-0.005em] text-foreground"
    >
      {group.kind === "overdue" ? (
        <span aria-hidden="true" className="size-1.5 self-center rounded-full bg-destructive" />
      ) : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{group.title}</span>
      <span className="text-[10.5px] font-normal tabular-nums text-theme-dim">{count}</span>
    </h2>
  );
}

function Hint({ children, keyboard = false }: { children: ReactNode; keyboard?: boolean }) {
  return (
    <p
      data-keyboard-hint={keyboard ? "" : undefined}
      className="mt-1 mb-0 text-xs leading-[1.45] text-theme-secondary"
    >
      {children}
    </p>
  );
}

function Margin({
  group,
  grouping,
  today,
  allRows,
  selectedDay,
  completedOpen,
  groupActions,
}: Omit<Props, "registry" | "selectedId" | "rowLimit" | "leaving" | "rowActions">) {
  const t = useT();
  const count = group.rows.length;
  if (group.kind === "overdue") {
    const oldest = oldestLateness(group.rows, today);
    return (
      <>
        <Heading group={group} count={count} />
        <Hint>{t("tasks.oldestIsLate", { count: oldest })}</Hint>
        <button
          type="button"
          className={cn(actionClass, "max-[860px]:hidden")}
          onClick={groupActions.moveOverdueToToday}
        >
          {t("tasks.moveAllToToday")}
        </button>
      </>
    );
  }
  if (group.kind === "today") {
    const done = group.rows.filter((row) => row.done).length;
    return (
      <>
        <Heading group={group} count={count} />
        <Hint>{longDate(today)}</Hint>
        <div
          role="img"
          aria-label={t("tasks.doneTodayOf", { done, count })}
          className="mt-3 max-w-[150px] max-[860px]:hidden"
        >
          <i className="block h-1 overflow-hidden rounded bg-theme-hover">
            <b
              className="task-meter-bar block h-full w-full rounded bg-accent-ink"
              style={{ transform: `scaleX(${count === 0 ? 0 : done / count})` }}
            />
          </i>
          <small className="mt-1.5 block text-[11px] tabular-nums text-theme-dim">
            {t("tasks.doneOf", { done, count })}
          </small>
        </div>
      </>
    );
  }
  if (group.kind === "upcoming") {
    const week = upcomingWeek(allRows, today);
    const thisWeek = week.reduce((total, day) => total + day.count, 0);
    return (
      <>
        <Heading group={group} count={count} />
        <Hint>
          {thisWeek === 0
            ? t("tasks.nothingNextWeek")
            : t("tasks.countNextWeek", { count: thisWeek })}
        </Hint>
        <div className="mt-3 grid max-w-[168px] grid-cols-7 gap-0.5 max-[860px]:hidden">
          {week.map((day) => {
            const date = parseDateKey(day.dueDate);
            return (
              <button
                key={day.dueDate}
                type="button"
                aria-pressed={selectedDay === day.dueDate}
                aria-label={t("tasks.dateTaskCount", {
                  date: longDate(day.dueDate),
                  count: day.count,
                })}
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-0.5 rounded-md border-0 bg-transparent px-0 pt-1 pb-[5px] text-[10px] text-theme-dim hover:bg-theme-hover/55 aria-pressed:bg-theme-hover aria-pressed:text-foreground",
                  settingsTransition,
                )}
                onClick={() => groupActions.selectDay(day.dueDate)}
              >
                {WEEKDAY().format(date).slice(0, 2)}
                <b
                  className={cn(
                    "text-[11.5px] font-medium tabular-nums",
                    selectedDay === day.dueDate ? "text-foreground" : "text-theme-secondary",
                  )}
                >
                  {date.getDate()}
                </b>
                <span className="flex h-1 gap-0.5" aria-hidden="true">
                  {Array.from({ length: Math.min(3, day.count) }, (_, index) => (
                    <i key={index} className="size-1 rounded-full bg-accent-ink" />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </>
    );
  }
  if (group.kind === "none") {
    return (
      <>
        <Heading group={group} count={count} />
        <Hint keyboard>
          {t("tasks.pressKey")} <kbd>D</kbd> {t("tasks.toGiveDate")}
        </Hint>
      </>
    );
  }
  if (group.kind === "completed") {
    return (
      <>
        <Heading group={group} count={count} />
        <Hint>{t("tasks.recentFirst")}</Hint>
        {count > COMPLETED_PREVIEW ? (
          <button
            type="button"
            className={actionClass}
            aria-expanded={completedOpen}
            onClick={groupActions.toggleCompleted}
          >
            {completedOpen ? t("tasks.showFewer") : t("tasks.showAll", { count })}
          </button>
        ) : null}
      </>
    );
  }
  if (group.kind === "detached") {
    return (
      <>
        <Heading group={group} count={count} />
        <Hint>{t("tasks.detachedHint")}</Hint>
      </>
    );
  }
  const late = group.rows.filter(
    (row) => !row.done && row.dueDate !== null && row.dueDate < today,
  ).length;
  const next = group.rows.find((row) => !row.done && row.dueDate !== null && row.dueDate >= today);
  function nextLabel(dueDate: DateKey): string {
    const label = dueLabel(dueDate, today);
    const relative = dueDate === today || dueDate === shiftDay(today, 1);
    return t("tasks.next", { date: relative ? label.toLowerCase() : label });
  }
  const status =
    late > 0
      ? t("tasks.overdueCount", { count: late })
      : next?.dueDate
        ? nextLabel(next.dueDate)
        : t("tasks.noDates");
  return (
    <>
      <Heading group={group} count={count} />
      <Hint>{group.folderTitle ? `${group.folderTitle} · ${status}` : status}</Hint>
      {group.noteId !== null && grouping === "note" ? (
        <button
          type="button"
          className={cn(actionClass, "max-[860px]:hidden")}
          onClick={() => {
            if (group.noteId !== null) groupActions.openNote(group.noteId);
          }}
        >
          {t("tasks.openNote")}
        </button>
      ) : null}
    </>
  );
}

export function TaskGroupSection(props: Props) {
  const {
    group,
    grouping,
    today,
    registry,
    selectedId,
    selectedDay,
    completedOpen,
    rowLimit,
    leaving,
    rowActions,
  } = props;
  const t = useT();
  const ref = useRef<HTMLElement>(null);
  const count = group.rows.length;
  const alert = group.kind === "overdue";

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return registry.register({ id: group.id, title: group.title, element, count, alert });
  }, [registry, group.id, group.title, count, alert]);

  const showSource = grouping === "due" || group.kind === "completed";
  function renderRows(rows: readonly TaskRow[], start: number, label: string, className?: string) {
    return (
      <ul className={cn("m-0 min-w-0 list-none p-0", className)} aria-label={label}>
        {rows.slice(0, Math.max(0, rowLimit - start)).map((row) => (
          <TaskListItem
            key={row.id}
            row={row}
            today={today}
            showSource={showSource}
            selected={row.id === selectedId}
            lit={selectedDay !== null && !row.done && row.dueDate === selectedDay}
            leaving={leaving.has(row.id)}
            actions={rowActions}
          />
        ))}
      </ul>
    );
  }
  const folded = group.kind === "completed" && count > COMPLETED_PREVIEW;

  return (
    <section
      ref={ref}
      id={groupDomId(group.id)}
      data-task-group={group.id}
      aria-labelledby={`${groupDomId(group.id)}-title`}
      className="grid scroll-mt-1 grid-cols-[168px_minmax(0,1fr)] gap-x-7 border-t border-theme-divider/85 pt-[22px] pb-2 first:border-t-0 first:pt-3 max-[860px]:grid-cols-1"
    >
      <div className="sticky top-3.5 min-w-0 self-start max-[860px]:static max-[860px]:mb-1.5">
        <Margin {...props} />
      </div>
      <div className="min-w-0">
        {folded ? (
          <>
            {renderRows(group.rows.slice(0, COMPLETED_PREVIEW), 0, group.title)}
            {completedOpen
              ? renderRows(
                  group.rows.slice(COMPLETED_PREVIEW),
                  COMPLETED_PREVIEW,
                  t("tasks.olderCompleted"),
                  "task-fold",
                )
              : null}
          </>
        ) : (
          renderRows(group.rows, 0, group.title)
        )}
      </div>
    </section>
  );
}
