import { parseDateKey, shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import {
  oldestLateness,
  type TaskGroup,
  type TaskGroupKind,
  type TaskRow,
} from "@skriuw/renderer-core/tasks/rows";
import { cn } from "@skriuw/shared/helpers/cn";
import { longDate } from "@/features/journal/text";
import { localDateFormat } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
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

const WEEKDAY = localDateFormat({ weekday: "long" }, "en");
const SHORT_WEEKDAY = localDateFormat({ weekday: "short" }, "en");
const DAY_MONTH = localDateFormat({ day: "numeric", month: "long" }, "en");

const quietAction = cn(
  "inline-flex h-7 cursor-pointer items-center rounded-md border-0 px-2.5 text-xs",
  settingsTransition,
  settingsPress,
);

function pickedLabel(peek: TodayPeek, today: DateKey): string {
  if (peek === "none") return t("tasks.withoutDate");
  if (peek === shiftDay(today, 1)) return t("tasks.dueTomorrow");
  return t("tasks.dueOnDay", { day: WEEKDAY().format(parseDateKey(peek)) });
}

function nothingPickedText(peek: TodayPeek, today: DateKey): string {
  if (peek === "none") return t("tasks.everyTaskDated");
  if (peek === shiftDay(today, 1)) return t("tasks.nothingDueTomorrow");
  return t("tasks.nothingDueOnDay", { day: WEEKDAY().format(parseDateKey(peek)) });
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
  const t = useT();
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
        <p className="m-0 text-[12.5px] text-theme-dim">{DAY_MONTH().format(date)}</p>
        <h2 className="m-0 mt-1 text-[28px] font-medium tracking-[-0.02em] text-foreground">
          {WEEKDAY().format(date)}
        </h2>
        <p className="m-0 mt-2 text-[13px] tabular-nums text-theme-secondary">
          {left === 0 && done > 0
            ? t("tasks.allDoneToday")
            : done > 0
              ? t("tasks.leftTodayDone", { count: left, done })
              : t("tasks.leftToday", { count: left })}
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
                {t("tasks.slipped", { count: overdue.group.rows.length })}
              </span>
              <span className="font-normal text-theme-dim">
                {t("tasks.oldestLate", { count: oldestLateness(overdue.group.rows, today) })}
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
              {t("tasks.moveAllToToday")}
            </button>
          </header>
          <RowList
            group={overdue.group}
            start={overdue.start}
            props={props}
            label={t("tasks.overdueGroup")}
          />
        </section>
      ) : null}

      <section aria-label={t("tasks.dueToday")} data-task-group="today">
        {dueToday.group ? (
          <RowList
            group={dueToday.group}
            start={dueToday.start}
            props={props}
            label={t("tasks.today")}
          />
        ) : (
          <p className="m-0 px-1 py-3 text-[13px] text-theme-dim">{t("tasks.nothingDueToday")}</p>
        )}
      </section>

      <section aria-labelledby="tasks-coming-title" className="mt-10">
        <h3
          id="tasks-coming-title"
          className="m-0 mb-2.5 px-1 text-xs font-medium text-theme-secondary"
        >
          {t("tasks.comingUp")}
        </h3>
        <div
          role="group"
          aria-label={t("tasks.pickDay")}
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
                aria-label={t("tasks.dateTaskCount", { date: longDate(day), count })}
                className={cn(
                  "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent py-2 text-theme-secondary hover:bg-theme-hover/55 aria-pressed:bg-theme-hover aria-pressed:text-foreground max-[540px]:min-w-[54px] max-[540px]:shrink-0 max-[540px]:snap-start",
                  settingsTransition,
                  settingsPress,
                )}
                onClick={() => onPeek(day)}
              >
                <span className="text-[11px] text-theme-dim">
                  {SHORT_WEEKDAY().format(dayDate)}
                </span>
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
            aria-label={t("tasks.noDateCount", { count: undated })}
            className={cn(
              "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent py-2 text-theme-secondary hover:bg-theme-hover/55 aria-pressed:bg-theme-hover aria-pressed:text-foreground max-[540px]:min-w-[60px] max-[540px]:shrink-0 max-[540px]:snap-start",
              settingsTransition,
              settingsPress,
            )}
            onClick={() => onPeek("none")}
          >
            <span className="truncate text-[11px] text-theme-dim">{t("tasks.noDate")}</span>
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
              label={pickedLabel(peek, today)}
            />
          ) : (
            <p className="m-0 px-1 py-3 text-[13px] text-theme-dim">
              {nothingPickedText(peek, today)}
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
            {t("tasks.moreAfter", {
              count: later,
              day: SHORT_WEEKDAY().format(parseDateKey(lastDay)),
            })}
          </button>
        ) : null}
      </section>
    </div>
  );
}
