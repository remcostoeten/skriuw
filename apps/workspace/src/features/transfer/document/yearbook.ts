import { t } from "@/shared/i18n/translate";
import {
  formatLongDate,
  formatMonthTitle,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import { selectJournalDays } from "@skriuw/renderer-core/journal/days";
import { journalEntryMood } from "@skriuw/renderer-core/journal/entries";
import { MOOD_LABELS, MOOD_LEVELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { isReadableDocument, parseStoredDocument } from "@/features/editor/schema";
import { showToast } from "@/shared/ui/toast";
import { reportFailure } from "../dialogs/report";
import { titleBlock, writeExport, type ExportFormat } from "./actions";
import { documentBlocks, type ExportBlock, type ExportResources } from "./blocks";
import { exportResources } from "./resources";

// Headings written inside an entry sit below the month and day headings.
const HEADING_OFFSET = 2;

export type YearbookDay = {
  dateKey: DateKey;
  noteIds: readonly string[];
  mood: MoodLevel | null;
};

export type YearbookPlan = {
  days: readonly YearbookDay[];
  /** Entries left out because they are locked. */
  locked: number;
};

function isSealed(state: RendererState, noteId: string): boolean {
  return (state.documents.get(noteId)?.sealed ?? null) !== null;
}

function hasContent(state: RendererState, noteId: string): boolean {
  if ((state.metadata.get(noteId)?.wordCount ?? 0) > 0) return true;
  if (state.sourceNodes.get(noteId)?.coverImageId) return true;
  const markdown = state.documents.get(noteId)?.markdown ?? "";
  return markdown.trim().length > 0;
}

/**
 * @name planYearbook
 * @description The days of a year that have something to print, oldest first.
 * A day counts with words, a picture or a mood. Locked entries are never read
 * and are only counted.
 *
 * @example
 * const { days, locked } = planYearbook(store.getState(), 2026);
 */
export function planYearbook(state: RendererState, year: number): YearbookPlan {
  const prefix = `${year}-`;
  const days: YearbookDay[] = [];
  let locked = 0;
  const ordered = [...selectJournalDays(state).values()]
    .filter((day) => day.dateKey.startsWith(prefix))
    .sort((left, right) => left.dateKey.localeCompare(right.dateKey));
  for (const day of ordered) {
    const ids = [day.primaryId, ...day.extraIds];
    const open = ids.filter((id) => !isSealed(state, id));
    locked += ids.length - open.length;
    if (open.length === 0) continue;
    const mood = journalEntryMood(state, open[0]!);
    const noteIds = open.filter((id) => hasContent(state, id));
    if (noteIds.length === 0 && mood === null) continue;
    days.push({ dateKey: day.dateKey, noteIds, mood });
  }
  return { days, locked };
}

function summaryLine(days: readonly YearbookDay[]): string {
  const moods = MOOD_LEVELS.map((level) => ({
    level,
    count: days.filter((day) => day.mood === level).length,
  }))
    .filter((entry) => entry.count > 0)
    .map((entry) => `${MOOD_LABELS[entry.level]} ${entry.count}`);
  const total = `${days.length} ${days.length === 1 ? "day" : "days"}`;
  return moods.length === 0 ? total : `${total}. Moods: ${moods.join(", ")}.`;
}

function plain(text: string): ExportBlock {
  return { kind: "placeholder", text };
}

function demote(block: ExportBlock): ExportBlock {
  return block.kind === "heading"
    ? { ...block, level: Math.min(6, block.level + HEADING_OFFSET) }
    : block;
}

async function entryBlocks(
  state: RendererState,
  noteId: string,
  resources: ExportResources,
): Promise<ExportBlock[]> {
  const blocks: ExportBlock[] = [];
  const coverId = state.sourceNodes.get(noteId)?.coverImageId;
  const cover = coverId ? await resources.image(coverId) : null;
  if (cover !== null) blocks.push({ kind: "figure", asset: cover, alt: "Cover" });
  const record = state.documents.get(noteId);
  if (!record) return blocks;
  if (!isReadableDocument(record.documentJson)) {
    return [...blocks, plain("This entry needs a newer version of Skriuw.")];
  }
  const body = await documentBlocks(parseStoredDocument(record.documentJson), resources);
  return [...blocks, ...body.map(demote)];
}

/**
 * @name yearbookBlocks
 * @description A year of journal entries as export blocks: a title page line,
 * then one section per month with each day's date, mood, text and pictures.
 *
 * @example
 * const blocks = await yearbookBlocks(state, 2026, plan.days, resources);
 */
export async function yearbookBlocks(
  state: RendererState,
  year: number,
  days: readonly YearbookDay[],
  resources: ExportResources,
): Promise<ExportBlock[]> {
  const blocks: ExportBlock[] = [titleBlock(`Journal ${year}`), plain(summaryLine(days))];
  let month = "";
  for (const day of days) {
    const dayMonth = day.dateKey.slice(0, 7);
    if (dayMonth !== month) {
      month = dayMonth;
      const monthIndex = Number(dayMonth.slice(5)) - 1;
      blocks.push({ kind: "pageBreak" });
      blocks.push(titleBlock(formatMonthTitle({ year, month: monthIndex }), 2));
    }
    blocks.push(titleBlock(formatLongDate(day.dateKey), 3));
    if (day.mood !== null) blocks.push(plain(`Mood: ${MOOD_LABELS[day.mood]}`));
    for (const noteId of day.noteIds) {
      blocks.push(...(await entryBlocks(state, noteId, resources)));
    }
  }
  return blocks;
}

/**
 * @name exportJournalYear
 * @description Exports one year of the journal as a printable book.
 *
 * @example
 * await exportJournalYear(store, 2026, "pdf");
 */
export async function exportJournalYear(
  store: RendererStore,
  year: number,
  format: ExportFormat,
): Promise<void> {
  const state = store.getState();
  const { days, locked } = planYearbook(state, year);
  const skipped = locked > 0 ? ` ${t("transfer.lockedEntriesLeftOut", { count: locked })}` : "";
  if (days.length === 0) {
    showToast({ message: `${t("transfer.nothingToExport", { year })}${skipped}` });
    return;
  }
  try {
    const blocks = await yearbookBlocks(state, year, days, exportResources(store));
    await writeExport(`Journal ${year}`, blocks, format);
    if (skipped) showToast({ message: skipped.trim() });
  } catch (error) {
    reportFailure(t("transfer.yearbookFailed"), error);
  }
}
