import type { NotePropertyOption } from "../contracts/workspace";

export type MoodLevel = "great" | "good" | "neutral" | "low" | "rough";

export const MOOD_LEVELS: readonly MoodLevel[] = ["great", "good", "neutral", "low", "rough"];

export const MOOD_LABELS: Record<MoodLevel, string> = {
  great: "Great",
  good: "Good",
  neutral: "Neutral",
  low: "Low",
  rough: "Rough",
};

export const MOOD_PROPERTY_OPTIONS: NotePropertyOption[] = [
  { id: "great", label: MOOD_LABELS.great, color: "green" },
  { id: "good", label: MOOD_LABELS.good, color: "teal" },
  { id: "neutral", label: MOOD_LABELS.neutral, color: "gray" },
  { id: "low", label: MOOD_LABELS.low, color: "amber" },
  { id: "rough", label: MOOD_LABELS.rough, color: "red" },
];

/**
 * @name isMoodLevel
 * @description Whether a stored property value names one of the five moods.
 *
 * @example
 * isMoodLevel("good"); // true
 */
export function isMoodLevel(value: string): value is MoodLevel {
  return MOOD_LEVELS.some((level) => level === value);
}
