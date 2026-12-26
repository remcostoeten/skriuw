import { t } from "@/shared/i18n/translate";
import { todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { resolveDueExpression } from "@skriuw/renderer-core/tasks/due-dates";
import {
  normalizeRecurrence,
  resolveRecurrenceExpression,
} from "@skriuw/renderer-core/tasks/recurrence";

export const MAX_PLAN_ITEMS = 50;
export const MAX_TASK_TITLE_BYTES = 500;
export const MAX_TAG_NAME_BYTES = 64;

/**
 * One proposed change in a reviewable plan. Nothing here has touched the
 * workspace: a plan is only ever applied through the ordinary domain
 * operations, and only after the writer confirms the items they want.
 */
export type AiPlanItem = {
  key: string;
  text: string;
  dueDate?: string;
  recurrence?: string;
};

type AiPlanParse = { ok: true; items: readonly AiPlanItem[] } | { ok: false; message: string };

const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/;
const CHECKBOX = /^\[[ xX]\]\s*/;
const TRAILING_PUNCTUATION = /[.,;:]+$/;
// A trailing "due: <words>" or "repeat: <rule>" segment of a task line.
const TASK_MARKER = /^(due|repeat):\s*(.+?)[.,;]?$/i;

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function candidateLines(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.replace(BULLET, "").replace(CHECKBOX, "").trim())
    .filter((line) => line.length > 0);
}

type Draft = Omit<AiPlanItem, "key">;

function collect(
  lines: readonly string[],
  normalize: (line: string) => Draft | null,
): AiPlanItem[] {
  const seen = new Set<string>();
  const items: AiPlanItem[] = [];
  for (const line of lines) {
    const draft = normalize(line);
    if (draft === null) {
      continue;
    }
    const key = [draft.text.toLowerCase(), draft.dueDate, draft.recurrence]
      .filter(Boolean)
      .join(" ");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    items.push({ key, ...draft });
  }
  return items;
}

function parsed(items: readonly AiPlanItem[], outcome: "tasks" | "tags"): AiPlanParse {
  if (items.length === 0) {
    return {
      ok: false,
      message: t(outcome === "tasks" ? "ai.noTaskList" : "ai.noTagList"),
    };
  }
  if (items.length > MAX_PLAN_ITEMS) {
    return {
      ok: false,
      message: t(outcome === "tasks" ? "ai.tooManyTasks" : "ai.tooManyTags", {
        count: items.length,
        limit: MAX_PLAN_ITEMS,
      }),
    };
  }
  return { ok: true, items };
}

/**
 * Splits the date and repeat markers off a task line. A value the device cannot
 * resolve goes back into the title, so nothing the note said is lost.
 */
function readTaskLine(line: string, today: DateKey): Draft {
  const [first = "", ...segments] = line.split("|");
  const title = [first.trim()];
  const draft: Partial<Draft> = {};
  for (const segment of segments) {
    const marker = TASK_MARKER.exec(segment.trim());
    if (!marker) {
      title.push(`| ${segment.trim()}`);
      continue;
    }
    const [, kind = "", value = ""] = marker;
    if (kind.toLowerCase() === "due") {
      const dueDate = resolveDueExpression(value, today);
      if (dueDate !== null) {
        draft.dueDate = dueDate;
        continue;
      }
    } else {
      const recurrence = normalizeRecurrence(value) ?? resolveRecurrenceExpression(value);
      if (recurrence !== null) {
        draft.recurrence = recurrence;
        continue;
      }
    }
    title.push(value);
  }
  return { ...draft, text: title.join(" ").replace(TRAILING_PUNCTUATION, "").trim() };
}

/**
 * Reads the extract-tasks output as a plan. Prose that came back instead of a
 * list is rejected rather than guessed at, so a confirmed plan never contains a
 * sentence of commentary posing as a task.
 */
export function parseTaskPlan(output: string, today: DateKey = todayKey()): AiPlanParse {
  const items = collect(candidateLines(output), (line) => {
    const draft = readTaskLine(line, today);
    if (draft.text.length === 0 || byteLength(draft.text) > MAX_TASK_TITLE_BYTES) {
      return null;
    }
    return draft;
  });
  return parsed(items, "tasks");
}

/**
 * Reads the suggest-tags output as a plan. Tag names are normalised the way the
 * mention menu would accept them: no leading `#`, no interior whitespace.
 */
export function parseTagPlan(output: string): AiPlanParse {
  const items = collect(candidateLines(output), (line) => {
    const text = line
      .replace(/^#+/, "")
      .replace(TRAILING_PUNCTUATION, "")
      .trim()
      .replace(/\s+/g, "-");
    if (text.length === 0 || byteLength(text) > MAX_TAG_NAME_BYTES) {
      return null;
    }
    return { text };
  });
  return parsed(items, "tags");
}

export function parseActionPlan(outcome: "tasks" | "tags", output: string): AiPlanParse {
  return outcome === "tasks" ? parseTaskPlan(output) : parseTagPlan(output);
}

/** The items a plan would still apply, given the ones the writer unticked. */
export function keptPlanItems(
  items: readonly AiPlanItem[],
  excluded: ReadonlySet<string>,
): readonly AiPlanItem[] {
  return items.filter((item) => !excluded.has(item.key));
}

export function planApplyError(
  outcome: "tasks" | "tags",
  selected: readonly AiPlanItem[],
): string | null {
  if (selected.length > 0) {
    return null;
  }
  return t(outcome === "tasks" ? "ai.chooseTask" : "ai.chooseTag");
}
