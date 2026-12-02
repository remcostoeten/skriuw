import {
  todayKey,
  formatLongDate,
  parseDateKey,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import { cn } from "@/shared/styling/class-names";
import { MOOD_OPTIONS } from "../model";
import { type JournalEntry } from "@skriuw/renderer-core/journal/entries";
import { type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { KeyboardEvent } from "react";
import { entryExcerpt } from "@skriuw/renderer-core/journal/on-this-day";

export type JournalViewProps = {
  store: RendererStore;
  selected: DateKey;
  headerSlot: HTMLElement | null;
};

export const MOOD_FILL: Record<MoodLevel, string> = {
  great: "bg-mood-great",
  good: "bg-mood-good",
  neutral: "bg-mood-neutral",
  low: "bg-mood-low",
  rough: "bg-mood-rough",
};

export const quietButton =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2.5 text-[13px] text-theme-secondary transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-theme-hover hover:text-foreground focus-visible:bg-theme-hover focus-visible:text-foreground focus-visible:outline-none active:scale-[0.97] aria-pressed:bg-theme-hover aria-pressed:text-foreground aria-expanded:text-foreground pointer-coarse:h-11 motion-reduce:active:scale-100";

export const iconButton = cn(quietButton, "w-8 justify-center px-0 pointer-coarse:w-11");

export const dayRow =
  "flex w-full cursor-pointer items-baseline gap-4 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-[13px] text-foreground transition-colors duration-150 hover:bg-theme-hover focus-visible:bg-theme-hover focus-visible:outline-none";

const SHORT_DAY = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" });
const SHORT_DAY_YEAR = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function shortDate(key: DateKey): string {
  const format = key.slice(0, 4) === todayKey().slice(0, 4) ? SHORT_DAY : SHORT_DAY_YEAR;
  return format.format(parseDateKey(key));
}

export function count(total: number, one: string, many = `${one}s`): string {
  return `${total.toLocaleString("en")} ${total === 1 ? one : many}`;
}

export function entryTitle(entry: JournalEntry): string {
  return entry.title === "Untitled" ? "No title" : entry.title;
}

export function dayLabel(key: DateKey, entry: JournalEntry | undefined): string {
  if (!entry) return `${formatLongDate(key)}, no entry`;
  const mood = entry.mood === null ? "" : `, ${MOOD_OPTIONS[entry.mood].label.toLowerCase()}`;
  return `${formatLongDate(key)}, ${entryTitle(entry)}${mood}`;
}

export function excerptOf(store: RendererStore, noteId: string): string {
  return entryExcerpt(store.getState().documents.get(noteId)?.markdown ?? "");
}

export function MoodDot({ mood, className }: { mood: MoodLevel | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        mood === null ? "bg-theme-divider" : MOOD_FILL[mood],
        className,
      )}
    />
  );
}

export function moveFocus(event: KeyboardEvent<HTMLElement>, selector: string): void {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (step === 0 || !(event.target instanceof HTMLElement) || !event.target.matches(selector)) {
    return;
  }
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  rows[rows.indexOf(event.target) + step]?.focus();
  event.preventDefault();
}
