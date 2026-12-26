/**
 * The filters that test a note itself rather than what it mentions: creation
 * and update dates, and property values.
 */

import type { NoteProperty } from "../contracts/workspace";
import { dateKeyOf, isDateKey, shiftDay, todayKey, type DateKey } from "../journal/dates";
import type { RendererState } from "../store/types";
import { normalizeEntityName } from "./query-parser";

export type NoteCondition = (noteId: string) => boolean;

type Comparison = ">" | ">=" | "<" | "<=" | "";

// An optional comparison followed by a year, month, day or a relative word.
const DATE_QUERY = /^(>=|<=|>|<)?(\d{4}(?:-\d{2}(?:-\d{2})?)?|today|yesterday)$/i;

function compare(left: string, comparison: Comparison, right: string): boolean {
  switch (comparison) {
    case ">":
      return left > right;
    case ">=":
      return left >= right;
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    default:
      return left === right;
  }
}

function dateTest(query: string, today: DateKey): ((key: DateKey) => boolean) | null {
  const match = DATE_QUERY.exec(query);
  if (!match) return null;
  const comparison = (match[1] ?? "") as Comparison;
  const word = (match[2] ?? "").toLowerCase();
  const expected = word === "today" ? today : word === "yesterday" ? shiftDay(today, -1) : word;
  if (expected.length === 10 && !isDateKey(expected)) return null;
  return (key) => compare(key.slice(0, expected.length), comparison, expected);
}

/** Matches notes created or updated in the period the query names, or null if it names none. */
export function dateCondition(
  state: RendererState,
  field: "created" | "updated",
  query: string,
  today: DateKey = todayKey(),
): NoteCondition | null {
  const matches = dateTest(query, today);
  if (!matches) return null;
  return (noteId) => {
    const at =
      field === "created"
        ? state.sourceNodes.get(noteId)?.createdAt
        : state.metadata.get(noteId)?.updatedAt;
    return at !== undefined && matches(dateKeyOf(new Date(at)));
  };
}

function labels(property: NoteProperty, ids: readonly string[]): string[] {
  return property.options.filter((option) => ids.includes(option.id)).map((option) => option.label);
}

function matchesValue(state: RendererState, property: NoteProperty, query: string): boolean {
  const wanted = normalizeEntityName(query);
  const { value } = property;
  function same(text: string): boolean {
    return normalizeEntityName(text) === wanted;
  }
  switch (value.type) {
    case "number":
    case "rating":
      return value.value !== null && value.value === Number(query);
    case "checkbox":
      return (value.value ? ["true", "yes"] : ["false", "no"]).includes(wanted);
    case "date":
      return dateTest(query, todayKey())?.(value.value) ?? false;
    case "select":
      return value.value !== null && labels(property, [value.value]).some(same);
    case "multi-select":
      return labels(property, value.value).some(same);
    case "person":
      return value.value.some((id) => same(state.people.get(id)?.name ?? ""));
    default:
      return normalizeEntityName(value.value).includes(wanted);
  }
}

/** Matches notes holding the property with that value, or null if no note has the property. */
export function propertyCondition(
  state: RendererState,
  name: string,
  query: string,
): NoteCondition | null {
  const key = normalizeEntityName(name);
  function named(noteId: string): NoteProperty[] {
    return (state.propertiesByNoteId.get(noteId) ?? []).filter(
      (property) => normalizeEntityName(property.name) === key,
    );
  }
  if (![...state.propertiesByNoteId.keys()].some((noteId) => named(noteId).length > 0)) {
    return null;
  }
  return (noteId) => named(noteId).some((property) => matchesValue(state, property, query));
}
