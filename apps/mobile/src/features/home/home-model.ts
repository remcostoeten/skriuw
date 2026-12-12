import type { NodeKind } from "@skriuw/renderer-core/contracts/workspace";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import {
  dateKeyOf,
  dayDistance,
  parseDateKey,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import { journalNoteIdForDate } from "@skriuw/renderer-core/journal/days";
import { journalEntryMood } from "@skriuw/renderer-core/journal/entries";
import type { MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { entryExcerpt } from "@skriuw/renderer-core/journal/on-this-day";
import { pinnedNodeIds } from "@skriuw/renderer-core/store/tree";
import type { RendererState, Selector } from "@skriuw/renderer-core/store/types";
import { projectTaskRows, type TaskRow } from "@skriuw/renderer-core/tasks/rows";
import { plural } from "../../shell/format";
import { idListsEqual } from "../../shell/tree-model";

export const RECENT_LIMIT = 5;

const EXCERPT_SOURCE_LIMIT = 800;
const HEADING = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY_AND_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export type HomeSections = {
  pinned: readonly string[];
  recent: readonly string[];
  folders: readonly string[];
};

export type NodeSummary = {
  kind: NodeKind;
  title: string;
  excerpt: string;
  locked: boolean;
  childCount: number;
  updatedAt: number;
};

export type TodayEntry = {
  excerpt: string;
  locked: boolean;
  mood: MoodLevel | null;
};

function updatedAt(state: RendererState, id: string): number {
  return state.metadata.get(id)?.updatedAt ?? state.sourceNodes.get(id)?.updatedAt ?? 0;
}

function isLocked(state: RendererState, id: string): boolean {
  return state.sourceNodes.get(id)?.lockedAt != null || state.documents.get(id)?.sealed != null;
}

function excerptOf(state: RendererState, id: string): string {
  return isLocked(state, id)
    ? ""
    : entryExcerpt((state.documents.get(id)?.markdown ?? "").slice(0, EXCERPT_SOURCE_LIMIT));
}

function recentNoteIds(state: RendererState): string[] {
  const recent: string[] = [];
  for (const id of state.noteIds) {
    const node = state.sourceNodes.get(id);
    if (node === undefined || node.pinnedAt != null || node.parentId === JOURNAL_ROOT_ID) continue;
    const at = updatedAt(state, id);
    const place = recent.findIndex((other) => updatedAt(state, other) < at);
    if (place < 0) recent.push(id);
    else recent.splice(place, 0, id);
    recent.length = Math.min(recent.length, RECENT_LIMIT);
  }
  return recent;
}

/**
 * @name selectHomeSections
 * @description What Home lists under today's card: pinned items, the notes
 * changed last, and the top-level folders. Journal entries stay out, because
 * the journal has its own row.
 *
 * @example
 * selectHomeSections(state).recent; // the five notes changed last
 */
export function selectHomeSections(state: RendererState): HomeSections {
  return {
    pinned: pinnedNodeIds([...state.sourceNodes.values()]),
    recent: recentNoteIds(state),
    folders: (state.childrenByParent.get(null) ?? []).filter(
      (id) => id !== JOURNAL_ROOT_ID && state.nodes.get(id)?.kind === "folder",
    ),
  };
}

export function homeSectionsEqual(left: HomeSections, right: HomeSections): boolean {
  return (
    idListsEqual(left.pinned, right.pinned) &&
    idListsEqual(left.recent, right.recent) &&
    idListsEqual(left.folders, right.folders)
  );
}

/**
 * @name nodeSummarySelector
 * @description One list row's view of a note or folder. A locked note never
 * gives up its text, also while it is unlocked.
 *
 * @example
 * nodeSummarySelector(noteId)(state)?.excerpt;
 */
export function nodeSummarySelector(id: string): Selector<NodeSummary | null> {
  return (state) => {
    const node = state.nodes.get(id);
    if (node === undefined) return null;
    const note = node.kind === "note";
    return {
      kind: node.kind,
      title: node.title,
      excerpt: note ? excerptOf(state, id) : "",
      locked: note && isLocked(state, id),
      childCount: state.childrenByParent.get(id)?.length ?? 0,
      updatedAt: updatedAt(state, id),
    };
  };
}

export function nodeSummariesEqual(left: NodeSummary | null, right: NodeSummary | null): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.kind === right.kind &&
    left.title === right.title &&
    left.excerpt === right.excerpt &&
    left.locked === right.locked &&
    left.childCount === right.childCount &&
    left.updatedAt === right.updatedAt
  );
}

export function todayEntrySelector(today: DateKey): Selector<TodayEntry> {
  return (state) => {
    const id = journalNoteIdForDate(state, today);
    if (id === null) return { excerpt: "", locked: false, mood: null };
    return {
      excerpt: excerptOf(state, id),
      locked: isLocked(state, id),
      mood: journalEntryMood(state, id),
    };
  };
}

export function todayEntriesEqual(left: TodayEntry, right: TodayEntry): boolean {
  return left.excerpt === right.excerpt && left.locked === right.locked && left.mood === right.mood;
}

/**
 * @name tasksDueText
 * @description Today's open tasks in one line, overdue ones included.
 *
 * @example
 * tasksDueText(rows, "2026-12-12"); // "3 tasks due, 1 overdue"
 */
export function tasksDueText(rows: readonly TaskRow[], today: DateKey): string {
  const due = rows.filter((row) => !row.done && row.dueDate !== null && row.dueDate <= today);
  if (due.length === 0) return "Nothing due today";
  const late = due.filter((row) => row.dueDate !== today).length;
  return `${plural(due.length, "task")} due${late > 0 ? `, ${late} overdue` : ""}`;
}

/**
 * @name tasksDueSelector
 * @description The tasks line alone, so editing a task's title or tags does
 * not redraw Home.
 *
 * @example
 * tasksDueSelector("2026-12-12")(state); // "Nothing due today"
 */
export function tasksDueSelector(today: DateKey): Selector<string> {
  return (state) => tasksDueText(projectTaskRows(state), today);
}

/**
 * @name hasOverdueSelector
 * @description Whether any open task is past its due date.
 *
 * @example
 * hasOverdueSelector("2026-12-12")(state); // false
 */
export function hasOverdueSelector(today: DateKey): Selector<boolean> {
  return (state) =>
    projectTaskRows(state).some((row) => !row.done && row.dueDate !== null && row.dueDate < today);
}

/**
 * @name untilNextDay
 * @description Milliseconds until the next local midnight, also on a day that
 * is an hour shorter or longer.
 *
 * @example
 * untilNextDay(new Date(2026, 11, 12, 23, 59)); // 60000
 */
export function untilNextDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

export function homeHeading(today: DateKey): string {
  return HEADING.format(parseDateKey(today)).replace(",", "");
}

/**
 * @name updatedLabel
 * @description The day a note last changed, as short as it can be said.
 *
 * @example
 * updatedLabel(Date.now(), todayKey()); // "Today"
 */
export function updatedLabel(at: number, today: DateKey): string {
  const date = new Date(at);
  const key = dateKeyOf(date);
  const distance = dayDistance(key, today);
  if (distance === 0) return "Today";
  if (distance === 1) return "Yesterday";
  return key.slice(0, 4) === today.slice(0, 4) ? DAY.format(date) : DAY_AND_YEAR.format(date);
}
