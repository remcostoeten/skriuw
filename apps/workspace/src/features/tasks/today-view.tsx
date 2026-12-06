import {
  formatLongDate,
  parseDateKey,
  shiftDay,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import {
  oldestLateness,
  type TaskGroup,
  type TaskGroupKind,
  type TaskRow,
} from "@skriuw/renderer-core/tasks/rows";
import { cn } from "@/shared/styling/class-names";
import { settingsPress, settingsTransition } from "@/shared/ui/settings-controls";
import type { TaskGroupActions } from "./task-group";
import { TaskListItem, type TaskRowActions } from "./task-row";

export type TodayPeek = DateKey | "none";

type Props = {
  groups: readonly TaskGroup[];
  offsets: readonly number[];
  rows: readonly TaskRow[];
  today: DateKey;
  peek: TodayPeek;
  rowLimit: number;
  selectedId: string | null;
  leaving: ReadonlySet<string>;
  rowActions: TaskRowActions;
  groupActions: TaskGroupActions;
  onPeek: (peek: TodayPeek) => void;
  onShowAll: () => void;
};

const WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "long" });
const SHORT_WEEKDAY = new Intl.DateTimeFormat("en", { weekday: "short" });
const DAY_MONTH = new Intl.DateTimeFormat("en", { day: "numeric", month: "long" });

const quietAction = cn(
  "inline-flex h-7 cursor-pointer items-center rounded-md border-0 px-2.5 text-xs",
  settingsTransition,
  settingsPress,
);

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function dayLabel(peek: TodayPeek, today: DateKey): string {
  if (peek === "none") return "without a date";
  if (peek === shiftDay(today, 1)) return "tomorrow";
  return `on ${WEEKDAY.format(parseDateKey(peek))}`;
}

function RowList({
  group,
  start,
  props,
  label,
}: {
  group: TaskGroup | undefined;
  start: number;
  props: Props;
  label: string;
}) {
  if (group === undefined) return null;
  return (
    <ul className="m-0 min-w-0 list-none p-0" aria-label={label}>
      {group.rows.slice(0, Math.max(0, props.rowLimit - start)).map((row) => (
        <TaskListItem
          key={row.id}
          row={row}
          today={props.today}
          showSource
          selected={row.id === props.selectedId}
          lit={false}
          leaving={props.leaving.has(row.id)}
          actions={props.rowActions}
        />
      ))}
    </ul>
  );
}

export function TodayView(props: Props) {
  const { groups, offsets, rows, today, peek, groupActions, onPeek, onShowAll } = props;
  function find(kind: TaskGroupKind): { group: TaskGroup | undefined; start: number } {
    const index = groups.findIndex((entry) => entry.kind === kind);
    return { group: groups[index], start: offsets[index] ?? 0 };
  }
  const overdue = find("overdue");
  const dueToday = find("today");
  const picked = find(peek === "none" ? "none" : "upcoming");
  const todayRows = dueToday.group?.rows ?? [];
  const left = todayRows.filter((row) => !row.done).length;
  const done = todayRows.length - left;
  const open = rows.filter((row) => !row.done);
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(today, index + 1));
  const lastDay = days[6] ?? today;
  const later = open.filter((row) => row.dueDate !== null && row.dueDate > lastDay).length;
  const undated = open.filter((row) => row.dueDate === null).length;
  const date = parseDateKey(today);

  return (
    <div className="mx-auto max-w-[680px] pt-6 max-[860px]:pt-3">
      <header className="mb-8 px-1">
        <p className="m-0 text-[12.5px] text-theme-dim">{DAY_MONTH.format(date)}</p>
        <h2 className="m-0 mt-1 text-[28px] font-medium tracking-[-0.02em] text-foreground">
          {WEEKDAY.format(date)}
        </h2>
        <p className="m-0 mt-2 text-[13px] tabular-nums text-theme-secondary">
          {left === 0 && done > 0
            ? "Everything for today is done."
            : `${plural(left, "task")} left today${done > 0 ? `, ${done} done` : ""}`}
        </p>
      </header>

      {overdue.group ? (
        <section
          aria-labelledby="tasks-slipped-title"
          data-task-group="overdue"
          className="mb-8 rounded-xl border border-theme-divider bg-theme-deep/70 px-3 pt-2.5 pb-1"
        >
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-1">
            <h3
              id="tasks-slipped-title"
              className="m-0 flex flex-1 flex-wrap items-baseline gap-x-2 text-[13px] font-medium text-foreground"
            >
              <span className="inline-flex items-center gap-[7px]">
                <i aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />
                {plural(overdue.group.rows.length, "task")} slipped
              </span>
              <span className="font-normal text-theme-dim">
                oldest {plural(oldestLateness(overdue.group.rows, today), "day")} late
              </span>
            </h3>
            <button
              type="button"
              className={cn(
                quietAction,
                "bg-accent-ink font-medium text-accent-ink-foreground hover:bg-accent-ink/90",
              )}
              onClick={groupActions.moveOverdueToToday}
            >
              Move all to today
            </button>
          </header>
          <RowList group={overdue.group} start={overdue.start} props={props} label="Overdue" />
        </section>
      ) : null}

      <section aria-label="Due today" data-task-group="today">
        {dueToday.group ? (
          <RowList group={dueToday.group} start={dueToday.start} props={props} label="Today" />
        ) : (
          <p className="m-0 px-1 py-3 text-[13px] text-theme-dim">
            Nothing is due today. Pull something in from below.
          </p>
        )}
      </section>

      <section aria-labelledby="tasks-coming-title" className="mt-10">
        <h3
          id="tasks-coming-title"
          className="m-0 mb-2.5 px-1 text-xs font-medium text-theme-secondary"
        >
          Coming up
        </h3>
        <div
          role="group"
          aria-label="Pick a day"
          className="grid grid-cols-8 gap-1 max-[540px]:-mx-1 max-[540px]:flex max-[540px]:snap-x max-[540px]:snap-mandatory max-[540px]:gap-1.5 max-[540px]:overflow-x-auto max-[540px]:px-1 max-[540px]:pb-1 max-[540px]:[overscroll-behavior-x:contain] max-[540px]:scrollbar-none"
        >
          {days.map((day) => {
            const count = open.filter((row) => row.dueDate === day).length;
            const active = peek === day;
            const dayDate = parseDateKey(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={active}
                aria-label={`${formatLongDate(day)}, ${plural(count, "task")}`}
                className={cn(
                  "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent py-2 text-theme-secondary hover:bg-theme-hover/55 aria-pressed:bg-theme-hover aria-pressed:text-foreground max-[540px]:min-w-[54px] max-[540px]:shrink-0 max-[540px]:snap-start",
                  settingsTransition,
                  settingsPress,
                )}
                onClick={() => onPeek(day)}
              >
                <span className="text-[11px] text-theme-dim">{SHORT_WEEKDAY.format(dayDate)}</span>
                <span className="text-[15px] tabular-nums">{dayDate.getDate()}</span>
                <span aria-hidden="true" className="flex h-1.5 gap-[3px]">
                  {Array.from({ length: Math.min(count, 3) }, (_, index) => (
                    <i
                      key={index}
                      className={cn(
                        "size-1.5 rounded-full",
                        active ? "bg-accent-ink" : "bg-theme-dim/70",
                      )}
                    />
                  ))}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={peek === "none"}
            aria-label={`No date, ${plural(undated, "task")}`}
            className={cn(
              "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent py-2 text-theme-secondary hover:bg-theme-hover/55 aria-pressed:bg-theme-hover aria-pressed:text-foreground max-[540px]:min-w-[60px] max-[540px]:shrink-0 max-[540px]:snap-start",
              settingsTransition,
              settingsPress,
            )}
            onClick={() => onPeek("none")}
          >
            <span className="truncate text-[11px] text-theme-dim">No date</span>
            <span className="text-[15px] tabular-nums">{undated}</span>
            <span aria-hidden="true" className="h-1.5" />
          </button>
        </div>
        <div className="mt-2">
          {picked.group ? (
            <RowList
              group={picked.group}
              start={picked.start}
              props={props}
              label={`Due ${dayLabel(peek, today)}`}
            />
          ) : (
            <p className="m-0 px-1 py-3 text-[13px] text-theme-dim">
              {peek === "none"
                ? "Every open task has a date."
                : `Nothing due ${dayLabel(peek, today)}.`}
            </p>
          )}
        </div>
        {later > 0 ? (
          <button
            type="button"
            className={cn(
              quietAction,
              "-ml-1 mt-2 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground",
            )}
            onClick={onShowAll}
          >
            {plural(later, "more task")} after {SHORT_WEEKDAY.format(parseDateKey(lastDay))}
          </button>
        ) : null}
      </section>
    </div>
  );
}
