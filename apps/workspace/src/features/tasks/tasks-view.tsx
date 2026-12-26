import { SavedTaskFilters } from "./saved-filters";
import "./tasks.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { TaskStatus } from "@skriuw/renderer-core/contracts/workspace";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { requestBlockReveal } from "@/features/editor/reveal-controller";
import { longDate } from "@/features/journal/text";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { activateReference } from "@/features/references/shell";
import { COMPACT_EMPTY_STATE_STYLE, EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState } from "@/shared/empty-state/empty-state";
import { RecordIllustration, SearchIllustration } from "@/shared/empty-state/illustrations";
import { useToday } from "@/shared/format/use-today";
import { CalendarIcon, FileTextIcon, SearchIcon, StarIcon } from "@/shared/icons/static";
import { useRouteFocus } from "@/shared/routing/app-route";
import { cn } from "@skriuw/shared/helpers/cn";
import { LedgerOutline } from "@/shared/ui/ledger-outline";
import { SegmentedControl, settingsTransition } from "@/shared/ui/settings-controls";
import { createLedgerRegistry } from "@/shared/ui/settings-ledger";
import { showToast } from "@/shared/ui/toast";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import { commitOperations } from "@/store/commit";
import { flushPendingWork } from "@/store/pending-work";
import { DueDatePopover } from "./due-date-popover";
import { isTypingTarget } from "./keyboard";
import { localizeTaskGroup } from "./text";
import {
  COMPLETED_PREVIEW,
  applyTaskOverlay,
  filterTaskRows,
  groupForToday,
  groupTasks,
  projectTaskRows,
  summarizeTasks,
  taskRowsEqual,
  visibleRowIds,
  type TaskGrouping,
  type TaskOverlay,
} from "@skriuw/renderer-core/tasks/rows";
import {
  buildSubtaskAdd,
  buildSubtaskToggle,
  buildTaskDueDates,
  buildTaskFields,
  buildTaskRecurrence,
  buildTaskStatus,
  buildTaskTitle,
  type TaskDueChange,
  type TaskFieldPatch,
  type TaskWriteResult,
} from "./operations";
import { TaskDetailSheet, type TaskSheetActions } from "./task-detail-sheet";
import { TaskGroupSection, groupDomId, type TaskGroupActions } from "./task-group";
import type { TaskRowActions } from "./task-row";
import { TodayView, type TodayPeek } from "./today-view";
import { createTaskWriter } from "./writer";

const SETTLE_MS = 1_100;
const FOLD_MS = 180;
const SHEET_CLOSE_MS = 150;
const INITIAL_ROW_LIMIT = 80;
const ROW_LIMIT_STEP = 60;
const ROW_LIMIT_SCROLL_MARGIN = 600;

type Props = {
  store: RendererStore;
};

type TasksMode = "today" | TaskGrouping;

type PopoverTarget = {
  taskId: string;
  anchor: HTMLElement;
  fromSheet: boolean;
};

type Undo = {
  run: () => void;
  dismiss: () => void;
};

const GROUPINGS = [
  {
    value: "today",
    get label() {
      return t("tasks.today");
    },
  },
  {
    value: "due",
    get label() {
      return t("tasks.dueDate");
    },
  },
  {
    value: "note",
    get label() {
      return t("tasks.note");
    },
  },
] as const;

const MODE_ORDER: readonly TasksMode[] = GROUPINGS.map((entry) => entry.value);

function nextMode(mode: TasksMode, step: 1 | -1): TasksMode {
  const index = MODE_ORDER.indexOf(mode);
  return MODE_ORDER[(index + step + MODE_ORDER.length) % MODE_ORDER.length] ?? "today";
}

const tabClass = cn(
  "flex min-h-8 w-full cursor-pointer items-center gap-[9px] rounded-[7px] border-0 bg-transparent px-[9px] py-[5px] text-left text-[13px] text-theme-secondary hover:bg-theme-hover/55 hover:text-foreground aria-selected:bg-theme-hover aria-selected:text-foreground",
  settingsTransition,
);

function nearListEnd(scroller: HTMLElement): boolean {
  return (
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < ROW_LIMIT_SCROLL_MARGIN
  );
}

function checkboxFor(taskId: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(
    `.task-checkbox[data-task-id="${CSS.escape(taskId)}"]`,
  );
}

function withEntry<Value>(set: ReadonlySet<Value>, value: Value): ReadonlySet<Value> {
  return set.has(value) ? set : new Set([...set, value]);
}

function withoutEntry<Value>(set: ReadonlySet<Value>, value: Value): ReadonlySet<Value> {
  if (!set.has(value)) return set;
  const next = new Set(set);
  next.delete(value);
  return next;
}

export function TasksView({ store }: Props) {
  const t = useT();
  const today = useToday();
  const rows = useRendererSelector(store, projectTaskRows, taskRowsEqual);
  const focusId = useRouteFocus();
  const [grouping, setGrouping] = useState<TasksMode>("today");
  const [peekChoice, setPeekChoice] = useState<TodayPeek | null>(null);
  const [query, setQuery] = useState("");
  const [overlay, setOverlay] = useState<ReadonlyMap<string, TaskOverlay>>(new Map());
  const [settling, setSettling] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [completedOpen, setCompletedOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<DateKey | null>(null);
  const [routedFocusId, setRoutedFocusId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [popover, setPopover] = useState<PopoverTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [rowLimit, setRowLimit] = useState(INITIAL_ROW_LIMIT);
  const [limitedFor, setLimitedFor] = useState({ grouping, query });
  const [registry] = useState(createLedgerRegistry);
  const [writer] = useState(() =>
    createTaskWriter(store, { flush: flushPendingWork, commit: commitOperations }),
  );
  const scrollerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const timersRef = useRef(new Map<string, number[]>());
  const closeTimerRef = useRef(0);
  const undoRef = useRef<Undo | null>(null);
  const revealedFocusId = useRef<string | null>(null);
  const focusedRowRef = useRef<string | null>(null);

  const shown = useMemo(() => applyTaskOverlay(rows, overlay), [rows, overlay]);
  const filtered = useMemo(() => filterTaskRows(shown, query), [shown, query]);
  const peek: TodayPeek =
    peekChoice !== null && (peekChoice === "none" || peekChoice > today)
      ? peekChoice
      : shiftDay(today, 1);
  const groups = useMemo(
    () =>
      (grouping === "today"
        ? groupForToday(filtered, today, peek, settling)
        : groupTasks(filtered, grouping, today, settling)
      ).map(localizeTaskGroup),
    [filtered, grouping, today, peek, settling, t],
  );
  const ids = useMemo(() => visibleRowIds(groups, completedOpen), [groups, completedOpen]);
  if (focusId !== routedFocusId) {
    setRoutedFocusId(focusId);
    if (focusId !== null && grouping === "today" && !ids.includes(focusId)) setGrouping("due");
  }
  if (limitedFor.grouping !== grouping || limitedFor.query !== query) {
    setLimitedFor({ grouping, query });
    setRowLimit(INITIAL_ROW_LIMIT);
  }
  const rowById = useMemo(() => new Map(shown.map((row) => [row.id, row])), [shown]);
  const rowsBefore = useMemo(() => {
    let total = 0;
    const offsets = groups.map((group) => {
      const before = total;
      const folded =
        group.kind === "completed" && group.rows.length > COMPLETED_PREVIEW && !completedOpen;
      total += folded ? COMPLETED_PREVIEW : group.rows.length;
      return before;
    });
    return { offsets, total };
  }, [groups, completedOpen]);
  const summary = summarizeTasks(shown, today);
  const noteCount = new Set(shown.filter((row) => !row.done).map((row) => row.noteId)).size;
  const todayCount = shown.filter(
    (row) => !row.done && row.dueDate !== null && row.dueDate <= today,
  ).length;

  const latest = useRef({
    ids,
    rowById,
    detailId,
    popover,
    query,
    grouping,
    today,
    groups,
    rowsBefore,
    rowLimit,
  });
  latest.current = {
    ids,
    rowById,
    detailId,
    popover,
    query,
    grouping,
    today,
    groups,
    rowsBefore,
    rowLimit,
  };

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null || rowLimit >= rowsBefore.total) return;
    const observer = new ResizeObserver(() => {
      if (nearListEnd(scroller)) {
        setRowLimit((limit) => Math.max(limit, rowLimit + ROW_LIMIT_STEP));
      }
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [rowLimit, rowsBefore]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const handles of timers.values())
        handles.forEach((handle) => window.clearTimeout(handle));
      window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (focusId === null) {
      revealedFocusId.current = null;
      return;
    }
    if (revealedFocusId.current === focusId) return;
    const target = checkboxFor(focusId);
    if (target) {
      revealedFocusId.current = focusId;
      target.scrollIntoView({ block: "center" });
      target.focus();
      return;
    }
    const position = rowPosition(focusId);
    if (position !== null && position > rowLimit) {
      setRowLimit((limit) => Math.max(limit, position + ROW_LIMIT_STEP));
    }
  }, [focusId, ids, rowLimit]);

  useLayoutEffect(() => {
    const id = focusedRowRef.current;
    const active = document.activeElement;
    if (id === null || (active !== null && active !== document.body)) return;
    const target = checkboxFor(id);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.closest("li")?.scrollIntoView({ block: "nearest" });
  }, [groups]);

  function patchOverlay(patches: ReadonlyMap<string, TaskOverlay>): void {
    if (patches.size === 0) return;
    setOverlay((current) => {
      const next = new Map(current);
      for (const [id, patch] of patches) next.set(id, { ...current.get(id), ...patch });
      return next;
    });
  }

  function dropOverlay(ids: readonly string[]): void {
    setOverlay((current) => {
      if (!ids.some((id) => current.has(id))) return current;
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  function submit(
    build: () => TaskWriteResult,
    readsDocument: boolean,
    patches: ReadonlyMap<string, TaskOverlay> = new Map(),
  ): Promise<boolean> {
    patchOverlay(patches);
    return writer.write(build, { readsDocument }).then((outcome) => {
      dropOverlay([...patches.keys()]);
      if (outcome.status === "refused") {
        setNotice(outcome.message);
        return false;
      }
      setNotice(null);
      outcome.committed.catch((error: unknown) => {
        console.error("task write rejected", error);
        setNotice(t("tasks.saveFailed"));
      });
      return true;
    });
  }

  function offerUndo(message: string, run: () => void): void {
    undoRef.current?.dismiss();
    let used = false;
    const undo: Undo = {
      run: () => {
        if (used) return;
        used = true;
        if (undoRef.current === undo) undoRef.current = null;
        run();
      },
      dismiss: () => undefined,
    };
    undo.dismiss = showToast({
      message,
      action: { label: t("tasks.undo"), run: undo.run },
      durationMs: 5_000,
    });
    undoRef.current = undo;
  }

  function clearTimers(id: string): void {
    timersRef.current.get(id)?.forEach((handle) => window.clearTimeout(handle));
    timersRef.current.delete(id);
  }

  function unsettle(id: string): void {
    clearTimers(id);
    setSettling((current) => withoutEntry(current, id));
    setLeaving((current) => withoutEntry(current, id));
  }

  function finishFold(id: string): void {
    timersRef.current.delete(id);
    const row = document.querySelector(`[data-task-row="${CSS.escape(id)}"]`);
    if (row?.contains(document.activeElement)) {
      const order = latest.current.ids;
      const index = order.indexOf(id);
      const neighbour = order[index + 1] ?? order[index - 1];
      if (neighbour) renderedCheckbox(neighbour)?.focus({ preventScroll: true });
    }
    setSettling((current) => withoutEntry(current, id));
    setLeaving((current) => withoutEntry(current, id));
  }

  function settle(id: string): void {
    clearTimers(id);
    setSettling((current) => withEntry(current, id));
    const fold = window.setTimeout(() => {
      setLeaving((current) => withEntry(current, id));
    }, SETTLE_MS);
    const finish = window.setTimeout(() => finishFold(id), SETTLE_MS + FOLD_MS);
    timersRef.current.set(id, [fold, finish]);
  }

  function setStatus(id: string, status: TaskStatus, undoable = true): void {
    const row = latest.current.rowById.get(id);
    if (!row || row.status === status) return;
    const previous = row.status;
    const done = status === "done";
    const staysInToday = latest.current.grouping !== "note" && row.dueDate === latest.current.today;
    if (done && !staysInToday) settle(id);
    if (!done) unsettle(id);
    void submit(
      () => buildTaskStatus(store.getState(), id, status, Date.now()),
      true,
      new Map([[id, { status }]]),
    ).then((applied) => {
      if (!applied) unsettle(id);
    });
    if (done && undoable) {
      offerUndo(t("tasks.completedNamed", { title: row.title }), () =>
        setStatus(id, previous, false),
      );
    }
  }

  function setDueDates(changes: readonly TaskDueChange[], message: string, undoable = true): void {
    const before = changes.flatMap((change) => {
      const row = latest.current.rowById.get(change.taskId);
      return row && row.dueDate !== change.dueDate
        ? [{ taskId: row.id, dueDate: row.dueDate }]
        : [];
    });
    const effective = changes.filter((change) =>
      before.some((entry) => entry.taskId === change.taskId),
    );
    if (effective.length === 0) return;
    void submit(
      () => buildTaskDueDates(store.getState(), effective, Date.now()),
      true,
      new Map(effective.map((change) => [change.taskId, { dueDate: change.dueDate }])),
    );
    if (undoable) {
      offerUndo(message, () => setDueDates(before, t("tasks.dueRestored"), false));
    }
  }

  function setDue(id: string, dueDate: DateKey | null): void {
    setDueDates(
      [{ taskId: id, dueDate }],
      dueDate === null ? t("tasks.dueCleared") : t("tasks.due", { date: longDate(dueDate) }),
    );
  }

  function openSource(id: string): void {
    const row = latest.current.rowById.get(id);
    if (!row) return;
    if (row.noteId === null || row.blockId === null) {
      showToast({ message: t("tasks.noNoteToOpen") });
      return;
    }
    requestBlockReveal(row.noteId, row.blockId);
    activateReference(store, "note", row.noteId);
  }

  function rowPosition(id: string): number | null {
    const { groups: current, rowsBefore: before } = latest.current;
    const groupIndex = current.findIndex((group) => group.rows.some((row) => row.id === id));
    const group = current[groupIndex];
    if (group === undefined) return null;
    return (before.offsets[groupIndex] ?? 0) + group.rows.findIndex((row) => row.id === id) + 1;
  }

  function renderedCheckbox(id: string): HTMLInputElement | null {
    const target = checkboxFor(id);
    if (target !== null || !latest.current.ids.includes(id)) return target;
    const position = rowPosition(id);
    if (position === null) return null;
    flushSync(() => setRowLimit((limit) => Math.max(limit, position + ROW_LIMIT_STEP)));
    return checkboxFor(id);
  }

  function handleListScroll(scroller: HTMLElement): void {
    setScrolled(scroller.scrollTop > 0);
    const { rowLimit: limit, rowsBefore: before } = latest.current;
    if (limit < before.total && nearListEnd(scroller)) {
      setRowLimit((current) => Math.max(current, limit + ROW_LIMIT_STEP));
    }
  }

  function focusRow(id: string): void {
    const target = renderedCheckbox(id);
    target?.focus({ preventScroll: true });
    target?.closest("li")?.scrollIntoView({ block: "nearest" });
  }

  function openDetail(id: string, focusTitle: boolean): void {
    window.clearTimeout(closeTimerRef.current);
    if (!focusTitle && latest.current.detailId === id) {
      closeDetail();
      return;
    }
    setClosing(false);
    setDetailId(id);
    setSheetId(id);
    if (focusTitle) {
      window.requestAnimationFrame(() =>
        document.querySelector<HTMLTextAreaElement>("[data-sheet-title]")?.focus(),
      );
    }
  }

  function closeDetail(): void {
    const id = latest.current.detailId;
    if (id === null) return;
    setDetailId(null);
    setClosing(true);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setClosing(false), SHEET_CLOSE_MS);
    focusRow(id);
  }

  function move(id: string, direction: "previous" | "next" | "first" | "last"): void {
    const order = latest.current.ids;
    const index = order.indexOf(id);
    const target =
      direction === "first"
        ? order[0]
        : direction === "last"
          ? order.at(-1)
          : order[Math.max(0, Math.min(order.length - 1, index + (direction === "next" ? 1 : -1)))];
    if (target === undefined) return;
    focusRow(target);
    if (latest.current.detailId !== null) {
      setDetailId(target);
      setSheetId(target);
    }
  }

  function openDue(id: string, anchor: HTMLElement): void {
    if (latest.current.popover?.taskId === id && latest.current.popover.anchor === anchor) {
      setPopover(null);
      return;
    }
    setPopover({ taskId: id, anchor, fromSheet: anchor.closest("[data-task-sheet]") !== null });
  }

  function closePopover(returnFocus: boolean): void {
    const target = latest.current.popover;
    setPopover(null);
    if (!returnFocus || !target) return;
    if (target.fromSheet) target.anchor.focus();
    else checkboxFor(target.taskId)?.focus({ preventScroll: true });
  }

  function switchGrouping(next: TasksMode): void {
    setGrouping(next);
    setSelectedDay(null);
    scrollerRef.current?.scrollTo({ top: 0 });
  }

  const actionsRef = useRef<{
    row: TaskRowActions;
    group: TaskGroupActions;
    sheet: TaskSheetActions;
  } | null>(null);
  const implementations = {
    toggle: (id: string) => {
      const row = latest.current.rowById.get(id);
      if (row) setStatus(id, row.done ? "todo" : "done");
    },
    openDetail,
    openDue,
    clearDue: (id: string) => setDue(id, null),
    openSource,
    move,
    moveOverdueToToday: () => {
      const overdue = groups.find((group) => group.kind === "overdue")?.rows ?? [];
      setDueDates(
        overdue.map((row) => ({ taskId: row.id, dueDate: today })),
        t("tasks.movedToToday", { count: overdue.length }),
      );
    },
    toggleCompleted: () => setCompletedOpen((open) => !open),
    selectDay: (dueDate: DateKey) => {
      setSelectedDay((current) => (current === dueDate ? null : dueDate));
      const first = latest.current.ids.find(
        (id) => latest.current.rowById.get(id)?.dueDate === dueDate,
      );
      if (first) renderedCheckbox(first)?.closest("li")?.scrollIntoView({ block: "nearest" });
    },
    openNote: (noteId: string) => activateReference(store, "note", noteId),
    close: closeDetail,
    returnToRow: () => {
      const id = latest.current.detailId;
      if (id) window.requestAnimationFrame(() => focusRow(id));
    },
    navigate: (direction: "previous" | "next") => {
      const order = latest.current.ids;
      const current = latest.current.detailId;
      const target =
        current === null
          ? undefined
          : order[order.indexOf(current) + (direction === "next" ? 1 : -1)];
      if (target === undefined) return;
      setDetailId(target);
      setSheetId(target);
      renderedCheckbox(target)?.closest("li")?.scrollIntoView({ block: "nearest" });
    },
    setStatus: (id: string, status: TaskStatus) => setStatus(id, status),
    setTitle: (id: string, title: string) => {
      void submit(
        () => buildTaskTitle(store.getState(), id, title, Date.now()),
        true,
        new Map([[id, { title }]]),
      );
    },
    setFields: (id: string, patch: TaskFieldPatch) => {
      void submit(() => buildTaskFields(store.getState(), id, patch, Date.now()), false);
    },
    setRecurrence: (id: string, recurrence: string | null) => {
      void submit(() => buildTaskRecurrence(store.getState(), id, recurrence, Date.now()), true);
    },
    toggleSubtask: (id: string, path: { list: number; item: number }) => {
      void submit(() => buildSubtaskToggle(store.getState(), id, path, Date.now()), true);
    },
    addSubtask: (id: string, title: string) => {
      void submit(() => buildSubtaskAdd(store.getState(), id, title, Date.now()), true);
    },
  };
  const implementationsRef = useRef(implementations);
  implementationsRef.current = implementations;
  actionsRef.current ??= {
    row: {
      toggle: (id) => implementationsRef.current.toggle(id),
      openDetail: (id, focusTitle) => implementationsRef.current.openDetail(id, focusTitle),
      openDue: (id, anchor) => implementationsRef.current.openDue(id, anchor),
      clearDue: (id) => implementationsRef.current.clearDue(id),
      openSource: (id) => implementationsRef.current.openSource(id),
      move: (id, direction) => implementationsRef.current.move(id, direction),
    },
    group: {
      moveOverdueToToday: () => implementationsRef.current.moveOverdueToToday(),
      toggleCompleted: () => implementationsRef.current.toggleCompleted(),
      selectDay: (dueDate) => implementationsRef.current.selectDay(dueDate),
      openNote: (noteId) => implementationsRef.current.openNote(noteId),
    },
    sheet: {
      close: () => implementationsRef.current.close(),
      returnToRow: () => implementationsRef.current.returnToRow(),
      navigate: (direction) => implementationsRef.current.navigate(direction),
      openSource: (id) => implementationsRef.current.openSource(id),
      openDue: (id, anchor) => implementationsRef.current.openDue(id, anchor),
      setStatus: (id, status) => implementationsRef.current.setStatus(id, status),
      setTitle: (id, title) => implementationsRef.current.setTitle(id, title),
      setFields: (id, patch) => implementationsRef.current.setFields(id, patch),
      setRecurrence: (id, recurrence) => implementationsRef.current.setRecurrence(id, recurrence),
      toggleSubtask: (id, path) => implementationsRef.current.toggleSubtask(id, path),
      addSubtask: (id, title) => implementationsRef.current.addSubtask(id, title),
    },
  };
  const actions = actionsRef.current;

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
    const typing = isTypingTarget(event.target);
    if (event.key === "Escape") {
      if (latest.current.popover) return;
      if (latest.current.detailId !== null && event.target !== searchRef.current) {
        event.preventDefault();
        closeDetail();
      } else if (latest.current.query.length > 0 && !typing) {
        event.preventDefault();
        setQuery("");
      }
      return;
    }
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "z"
    ) {
      if (typing || undoRef.current === null) return;
      event.preventDefault();
      const undo = undoRef.current;
      undo.dismiss();
      undo.run();
      return;
    }
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "/") {
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    } else if (event.key === "g" || event.key === "G") {
      event.preventDefault();
      switchGrouping(nextMode(latest.current.grouping, event.shiftKey ? -1 : 1));
    }
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      keyHandlerRef.current(event);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function scrollToGroup(groupId: string): void {
    const { groups: current, rowsBefore: before, rowLimit: limit } = latest.current;
    const groupIndex = current.findIndex((group) => group.id === groupId);
    if (groupIndex >= 0) {
      const needed = (before.offsets[groupIndex] ?? 0) + 1;
      if (needed > limit) {
        flushSync(() => setRowLimit((value) => Math.max(value, needed + ROW_LIMIT_STEP)));
      }
    }
    const element = document.getElementById(groupDomId(groupId));
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = nextMode(grouping, event.key === "ArrowDown" ? 1 : -1);
    switchGrouping(next);
    document.getElementById(`tasks-tab-${next}`)?.focus();
  }

  const detailState = detailId !== null ? "open" : closing ? "closing" : "";
  const shownSheetId = detailId ?? (closing ? sheetId : null);
  const sheetIndex = shownSheetId === null ? -1 : ids.indexOf(shownSheetId);
  const popoverRow = popover ? rowById.get(popover.taskId) : undefined;

  const summaryText =
    shown.length === 0
      ? t("tasks.fromChecklists")
      : [
          t("tasks.openCount", { count: summary.open }),
          summary.overdue > 0 ? t("tasks.overdueCount", { count: summary.overdue }) : null,
          t("tasks.doneTodayCount", { count: summary.doneToday }),
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <main
      className="tasks-page relative col-[2/-1] grid min-h-0 min-w-0 grid-cols-[232px_minmax(0,1fr)] bg-theme-editor max-[860px]:grid-cols-1"
      aria-labelledby="tasks-title"
    >
      <nav
        aria-label={t("tasks.title")}
        className="flex min-h-0 flex-col border-r border-theme-divider bg-theme-deep px-2.5 pt-3 pb-2.5 text-theme-secondary max-[860px]:hidden"
      >
        <div className="group relative mx-0.5 mb-3.5 flex-none">
          <SearchIcon
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-[9px] -translate-y-1/2 text-theme-secondary transition-colors duration-150 group-focus-within:text-foreground"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t("tasks.filterTasks")}
            aria-label={t("tasks.filterTasks")}
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-lg border border-border bg-background py-0 pr-[30px] pl-[29px] text-[12.5px] text-foreground outline-0 transition-[border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] placeholder:text-theme-dim hover:border-theme-btn-outline focus-visible:border-ring [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setQuery("");
              } else if (event.key === "ArrowDown" || event.key === "Enter") {
                event.preventDefault();
                const first = ids[0];
                if (first) focusRow(first);
              }
            }}
          />
          <kbd
            aria-hidden="true"
            className="absolute top-1/2 right-[7px] -translate-y-1/2 transition-opacity duration-150 group-focus-within:opacity-0"
          >
            /
          </kbd>
        </div>
        <div className="mx-0.5 -mt-2 mb-2.5 flex-none empty:hidden">
          <SavedTaskFilters store={store} query={query} onApply={setQuery} />
        </div>
        <div className="px-[9px] pb-[5px] text-[11px] text-theme-dim">{t("tasks.view")}</div>
        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("tasks.tasksView")}
          className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto [scrollbar-width:thin]"
        >
          {GROUPINGS.map((entry) => {
            const active = grouping === entry.value;
            return [
              <button
                key={entry.value}
                id={`tasks-tab-${entry.value}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="tasks-list"
                tabIndex={active ? 0 : -1}
                className={tabClass}
                onClick={() => switchGrouping(entry.value)}
                onKeyDown={onTabKeyDown}
              >
                {entry.value === "today" ? (
                  <StarIcon size={15} aria-hidden="true" className="flex-none opacity-85" />
                ) : entry.value === "due" ? (
                  <CalendarIcon size={15} aria-hidden="true" className="flex-none opacity-85" />
                ) : (
                  <FileTextIcon size={15} aria-hidden="true" className="flex-none opacity-85" />
                )}
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                <span className="text-[10.5px] tabular-nums text-theme-dim">
                  {(entry.value === "today"
                    ? todayCount
                    : entry.value === "due"
                      ? summary.open
                      : noteCount) || ""}
                </span>
              </button>,
              entry.value === "today" ? null : (
                <LedgerOutline
                  key={`${entry.value}-outline`}
                  open={active}
                  registry={registry}
                  scrollerRef={scrollerRef}
                  onJump={scrollToGroup}
                />
              ),
            ];
          })}
        </div>
        <p
          id="tasks-keyboard-help"
          data-keyboard-hint=""
          className="flex flex-wrap gap-x-2.5 gap-y-[5px] px-1 pt-3 text-[10.5px] whitespace-nowrap text-theme-dim"
        >
          <span>
            <kbd>/</kbd> {t("tasks.filter")}
          </span>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> {t("tasks.move")}
          </span>
          <span>
            <kbd>Space</kbd> {t("tasks.done")}
          </span>
          <span>
            <kbd>D</kbd> {t("tasks.date")}
          </span>
          <span>
            <kbd>Enter</kbd> {t("tasks.details")}
          </span>
          <span>
            <kbd>O</kbd> {t("tasks.noteKey")}
          </span>
          <span>
            <kbd>G</kbd> {t("tasks.view")}
          </span>
          <span>
            <kbd>Ctrl</kbd> <kbd>Z</kbd> {t("tasks.undo")}
          </span>
          <span className="sr-only">{t("tasks.jumpKeys")}</span>
        </p>
      </nav>

      <div
        className="tasks-pane relative grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)_auto]"
        data-detail={detailState}
      >
        <div className="flex min-h-0 min-w-0 flex-col">
          <header
            className={cn(
              "relative flex h-[52px] flex-none items-center border-b px-10 transition-[border-color] duration-150 max-[860px]:px-4",
              scrolled ? "border-theme-divider" : "border-transparent",
            )}
          >
            <div className="mx-auto flex w-full max-w-[900px] min-w-0 items-center gap-3">
              <h1
                id="tasks-title"
                className="m-0 text-[15px] font-medium tracking-[-0.01em] text-foreground"
              >
                {t("tasks.title")}
              </h1>
              <p className="m-0 min-w-0 flex-1 truncate text-[12.5px] tabular-nums text-theme-secondary max-[520px]:hidden">
                {summaryText}
              </p>
              <div className="hidden max-[860px]:ml-auto max-[860px]:block">
                <SegmentedControl
                  label={t("tasks.tasksView")}
                  value={grouping}
                  options={GROUPINGS}
                  onChange={switchGrouping}
                />
              </div>
            </div>
            {shownSheetId === null ? (
              <WindowControlsSlot className="absolute top-0 right-0" />
            ) : null}
          </header>
          {rows.length > 0 ? (
            <div className="hidden flex-none px-4 pt-1 pb-2 max-[860px]:block">
              <div className="group relative flex items-center">
                <SearchIcon
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 text-theme-secondary transition-colors duration-150 group-focus-within:text-foreground"
                />
                <input
                  type="search"
                  value={query}
                  placeholder={t("tasks.filterTasks")}
                  aria-label={t("tasks.filterTasks")}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 w-full rounded-lg border border-border bg-background py-0 pr-9 pl-9 text-[13px] text-foreground outline-0 transition-[border-color] duration-150 placeholder:text-theme-dim focus-visible:border-ring pointer-coarse:h-10 [&::-webkit-search-cancel-button]:hidden"
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setQuery("");
                    }
                  }}
                />
                {query.length > 0 ? (
                  <button
                    type="button"
                    data-compact-control=""
                    aria-label={t("tasks.clearTaskFilter")}
                    className="absolute right-1.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground"
                    onClick={() => setQuery("")}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
              <SavedTaskFilters store={store} query={query} onApply={setQuery} />
            </div>
          ) : null}
          {notice ? (
            <div
              role="alert"
              className="mx-[max(40px,calc((100%-900px)/2))] mb-1.5 flex items-center gap-2.5 rounded-lg border border-destructive/25 bg-destructive/10 py-2 pr-2.5 pl-3 text-[12.5px] text-destructive max-[860px]:mx-4"
            >
              <span className="flex-1">{notice}</span>
              <button
                type="button"
                data-compact-control=""
                aria-label={t("tasks.dismiss")}
                className="size-[22px] cursor-pointer rounded-md border-0 bg-transparent text-current opacity-80 hover:bg-destructive/15 hover:opacity-100"
                onClick={() => setNotice(null)}
              >
                ✕
              </button>
            </div>
          ) : null}
          <div
            ref={scrollerRef}
            id="tasks-list"
            className="min-h-0 flex-1 overflow-y-auto px-10 pb-[72px] [scrollbar-width:thin] max-[860px]:px-4"
            onScroll={(event) => handleListScroll(event.currentTarget)}
            onFocus={(event) => {
              const target = event.target;
              focusedRowRef.current =
                target instanceof HTMLInputElement && target.classList.contains("task-checkbox")
                  ? (target.dataset.taskId ?? null)
                  : null;
            }}
          >
            {rows.length === 0 ? (
              <div className="grid h-full place-items-center pb-20">
                <EmptyState
                  colors={EMPTY_STATE_COLORS}
                  illustration={<RecordIllustration />}
                  title={t("tasks.noTasks")}
                  description={
                    <>
                      {t("tasks.type")}{" "}
                      <code className="rounded bg-theme-hover px-[5px] py-px font-mono text-[11.5px] text-foreground">
                        - []
                      </code>{" "}
                      {t("tasks.emptyHint")}
                    </>
                  }
                />
              </div>
            ) : (grouping === "today" ? filtered.length === 0 : groups.length === 0) ? (
              <EmptyState
                colors={EMPTY_STATE_COLORS}
                style={COMPACT_EMPTY_STATE_STYLE}
                illustration={<SearchIllustration />}
                title={t("tasks.noMatches", { query: query.trim() })}
                description={
                  <span className="inline-flex flex-col items-center gap-2.5">
                    <span data-keyboard-hint="">
                      <kbd>Esc</kbd> {t("tasks.clearsFilter")}
                    </span>
                    <button
                      type="button"
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-theme-hover"
                      onClick={() => setQuery("")}
                    >
                      {t("tasks.clearFilter")}
                    </button>
                  </span>
                }
              />
            ) : grouping === "today" ? (
              <TodayView
                groups={groups}
                offsets={rowsBefore.offsets}
                rows={filtered}
                today={today}
                peek={peek}
                rowLimit={rowLimit}
                selectedId={detailId}
                leaving={leaving}
                rowActions={actions.row}
                groupActions={actions.group}
                onPeek={setPeekChoice}
                onShowAll={() => switchGrouping("due")}
              />
            ) : (
              <div className="mx-auto max-w-[900px]">
                {groups.map((group, index) => {
                  const groupLimit = rowLimit - (rowsBefore.offsets[index] ?? 0);
                  if (index > 0 && groupLimit <= 0) return null;
                  return (
                    <TaskGroupSection
                      key={group.id}
                      rowLimit={groupLimit}
                      group={group}
                      grouping={grouping}
                      today={today}
                      allRows={shown}
                      registry={registry}
                      selectedId={detailId}
                      selectedDay={selectedDay}
                      completedOpen={completedOpen}
                      leaving={leaving}
                      rowActions={actions.row}
                      groupActions={actions.group}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <aside
          className="task-sheet"
          aria-label={t("tasks.taskDetails")}
          data-task-sheet=""
          inert={detailId === null}
        >
          <div className="task-sheet-inner">
            {shownSheetId !== null ? (
              <TaskDetailSheet
                store={store}
                taskId={shownSheetId}
                overlay={overlay.get(shownSheetId)}
                today={today}
                hasPrevious={sheetIndex > 0}
                hasNext={sheetIndex >= 0 && sheetIndex < ids.length - 1}
                actions={actions.sheet}
              />
            ) : null}
          </div>
        </aside>
      </div>
      {popover && popoverRow ? (
        <DueDatePopover
          key={`${popover.taskId}-${popover.fromSheet}`}
          anchor={popover.anchor}
          title={popoverRow.title}
          current={popoverRow.dueDate}
          today={today}
          onClose={closePopover}
          onCommit={(dueDate) => {
            closePopover(true);
            setDue(popover.taskId, dueDate);
          }}
        />
      ) : null}
    </main>
  );
}
