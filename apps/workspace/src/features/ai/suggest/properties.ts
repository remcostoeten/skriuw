import {
  foldOptionLabel,
  propertyColumnKey,
  type DatabaseColumn,
  type PropertyColumn,
} from "@skriuw/renderer-core/database/columns";
import type { DatabaseRow } from "@skriuw/renderer-core/database/rows";
import {
  planCellWrite,
  type CellInput,
  type DatabaseWrite,
} from "@skriuw/renderer-core/database/writes";
import type { PropertyIdFactory, NotePropertyType } from "@skriuw/renderer-core/properties/types";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { LOCKED_NOTE_AI_REFUSAL, isWithheldFromAi } from "@/features/ai/locked-note";
import { isReplyObject, parseReplyJson, replyLine, type JsonValue } from "@/features/ai/reply-json";

export const MAX_SUGGEST_CARDS = 30;
export const MAX_SUGGEST_BYTES = 128 * 1024;
const MAX_TEXT_VALUE_BYTES = 2_000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const SUGGESTABLE: ReadonlySet<NotePropertyType> = new Set([
  "select",
  "multi-select",
  "checkbox",
  "number",
  "rating",
  "date",
  "text",
]);

export type SuggestCard = { noteId: string; title: string };

export type SuggestRequest = {
  payload: string;
  cards: readonly SuggestCard[];
  columns: readonly PropertyColumn[];
};

export type PropertySuggestion = {
  key: string;
  noteId: string;
  title: string;
  column: PropertyColumn;
  current: string;
  proposed: string;
  input: CellInput;
};

type SuggestBuild = { ok: true; request: SuggestRequest } | { ok: false; message: string };

type SuggestParse =
  | { ok: true; suggestions: readonly PropertySuggestion[]; skipped: number }
  | { ok: false; message: string };

type Proposal = { proposed: string; input: CellInput };

const UNUSABLE =
  "The model did not return usable suggestions. Try again, or pick a different model.";

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * @name suggestableColumns
 * @description The database columns a model may propose values for. A select
 * column needs options, because only existing options are ever proposed.
 *
 * @example
 * const choices = suggestableColumns(model.columns);
 */
export function suggestableColumns(columns: readonly DatabaseColumn[]): PropertyColumn[] {
  return columns.filter(
    (column): column is PropertyColumn =>
      column.kind === "property" &&
      SUGGESTABLE.has(column.type) &&
      ((column.type !== "select" && column.type !== "multi-select") || column.options.length > 0),
  );
}

/**
 * @name propertyText
 * @description A note's stored value for a column as the writer reads it,
 * empty when the note has none.
 *
 * @example
 * propertyText(state, noteId, statusColumn);
 */
export function propertyText(state: RendererState, noteId: string, column: PropertyColumn): string {
  const property = (state.propertiesByNoteId.get(noteId) ?? []).find(
    (candidate) => propertyColumnKey(candidate.name) === column.key,
  );
  if (property === undefined) return "";
  const labels = new Map(property.options.map((option) => [option.id, option.label]));
  const stored = property.value;
  if (stored.type === "select") return labels.get(stored.value ?? "") ?? "";
  if (stored.type === "multi-select") {
    return stored.value.map((id) => labels.get(id) ?? "").join(", ");
  }
  if (stored.type === "checkbox") return stored.value ? "Yes" : "No";
  return stored.value === null ? "" : String(stored.value);
}

function columnLine(column: PropertyColumn): string {
  const options = column.options.map((option) => option.label).join(" | ");
  return column.type === "select" || column.type === "multi-select"
    ? `- ${column.name} (${column.type}), options: ${options}`
    : `- ${column.name} (${column.type})`;
}

/**
 * @name buildSuggestRequest
 * @description Exactly what is sent for the chosen cards and properties. Locked
 * notes are left out, and an oversized selection is refused, never trimmed.
 *
 * @example
 * const built = buildSuggestRequest(state, chosenRows, chosenColumns);
 */
export function buildSuggestRequest(
  state: RendererState,
  rows: readonly DatabaseRow[],
  columns: readonly PropertyColumn[],
): SuggestBuild {
  const open = rows.filter((row) => !row.locked && !isWithheldFromAi(state, row.noteId));
  if (open.length === 0) return { ok: false, message: "Choose at least one note." };
  if (columns.length === 0) return { ok: false, message: "Choose at least one property." };
  if (open.length > MAX_SUGGEST_CARDS) {
    return { ok: false, message: `Choose at most ${MAX_SUGGEST_CARDS} notes at a time.` };
  }
  const notes = open.map((row, index) => {
    const current = columns
      .map((column) => `${column.name}=${propertyText(state, row.noteId, column) || "empty"}`)
      .join(", ");
    const body = state.documents.get(row.noteId)?.markdown.trim() ?? "";
    return `[${index + 1}] ${row.title}\nCurrent: ${current}\n${body}`;
  });
  const payload = `Properties:\n${columns.map(columnLine).join("\n")}\n\nNotes:\n\n${notes.join("\n\n---\n\n")}`;
  if (byteLength(payload) > MAX_SUGGEST_BYTES) {
    return {
      ok: false,
      message: `These notes are ${byteLength(payload).toLocaleString()} bytes and the limit is ${MAX_SUGGEST_BYTES.toLocaleString()} bytes. Choose fewer notes. Skriuw doesn't truncate them.`,
    };
  }
  return {
    ok: true,
    request: {
      payload,
      cards: open.map((row) => ({ noteId: row.noteId, title: row.title })),
      columns,
    },
  };
}

function optionLabel(column: PropertyColumn, value: JsonValue | undefined): string | null {
  const key = foldOptionLabel(replyLine(value));
  return column.options.find((option) => option.key === key)?.label ?? null;
}

function labelsProposal(labels: readonly string[]): Proposal {
  return { proposed: labels.join(", "), input: { kind: "labels", labels } };
}

function validDate(text: string): boolean {
  if (!DATE_KEY.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function proposalFor(column: PropertyColumn, value: JsonValue | undefined): Proposal | null {
  switch (column.type) {
    case "select": {
      const label = optionLabel(column, value);
      return label === null ? null : labelsProposal([label]);
    }
    case "multi-select": {
      if (!Array.isArray(value) || value.length === 0) return null;
      const labels = value.map((entry) => optionLabel(column, entry));
      const known = labels.filter((label): label is string => label !== null);
      return known.length === labels.length ? labelsProposal([...new Set(known)]) : null;
    }
    case "checkbox":
      if (value !== true && value !== false) return null;
      return {
        proposed: value ? "Yes" : "No",
        input: { kind: "value", value: { valueVersion: 1, type: "checkbox", value } },
      };
    case "number":
    case "rating": {
      if (!Number.isFinite(value)) return null;
      const number = Number(value);
      const whole = Number.isInteger(number) && number >= 0 && number <= 5;
      if (column.type === "rating" && !whole) return null;
      return {
        proposed: String(number),
        input: { kind: "value", value: { valueVersion: 1, type: column.type, value: number } },
      };
    }
    case "date": {
      const text = replyLine(value);
      return validDate(text)
        ? {
            proposed: text,
            input: { kind: "value", value: { valueVersion: 1, type: "date", value: text } },
          }
        : null;
    }
    case "text": {
      const text = replyLine(value);
      return text.length === 0 || byteLength(text) > MAX_TEXT_VALUE_BYTES
        ? null
        : {
            proposed: text,
            input: { kind: "value", value: { valueVersion: 1, type: "text", value: text } },
          };
    }
    default:
      return null;
  }
}

/**
 * @name parseSuggestions
 * @description Reads the reply against what was sent. A value that does not fit
 * its property, such as an option that does not exist, is skipped and counted.
 *
 * @example
 * const parsed = parseSuggestions(run.preview, request, store.getState());
 */
export function parseSuggestions(
  output: string,
  request: SuggestRequest,
  state: RendererState,
): SuggestParse {
  const reply = parseReplyJson(output);
  if (!isReplyObject(reply) || !Array.isArray(reply.suggestions)) {
    return { ok: false, message: UNUSABLE };
  }
  const suggestions = new Map<string, PropertySuggestion>();
  let skipped = 0;
  for (const entry of reply.suggestions) {
    if (!isReplyObject(entry)) {
      skipped += 1;
      continue;
    }
    const card = request.cards[Number(entry.note) - 1];
    const name = propertyColumnKey(replyLine(entry.property));
    const column = request.columns.find((candidate) => candidate.key === name);
    const proposal = column === undefined ? null : proposalFor(column, entry.value);
    if (card === undefined || column === undefined || proposal === null) {
      skipped += 1;
      continue;
    }
    const current = propertyText(state, card.noteId, column);
    const key = `${card.noteId}:${column.key}`;
    if (current === proposal.proposed || suggestions.has(key)) continue;
    suggestions.set(key, { key, ...card, column, current, ...proposal });
  }
  return { ok: true, suggestions: [...suggestions.values()], skipped };
}

/**
 * @name planSuggestion
 * @description The cell write for one accepted suggestion, refused when the
 * note was locked or its value changed since the model read it.
 *
 * @example
 * const write = planSuggestion(store.getState(), suggestion, Date.now(), idFactory);
 */
export function planSuggestion(
  state: RendererState,
  suggestion: PropertySuggestion,
  at: number,
  createId: PropertyIdFactory,
): DatabaseWrite {
  const { noteId, column, current, input } = suggestion;
  if (isWithheldFromAi(state, noteId)) {
    return { status: "refused", message: LOCKED_NOTE_AI_REFUSAL };
  }
  if (propertyText(state, noteId, column) !== current) {
    return { status: "refused", message: "This value changed since the suggestion was made." };
  }
  return planCellWrite(state, noteId, column, input, at, createId);
}
