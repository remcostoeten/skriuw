import type { MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { moodLabel } from "./text";

export type Mood = {
  level: MoodLevel;
  label: string;
  icon: string;
  colorClass: string;
};

export const MOOD_OPTIONS: Record<MoodLevel, Mood> = {
  great: moodOption("great", "++", "text-emerald-500"),
  good: moodOption("good", "+", "text-teal-500"),
  neutral: moodOption("neutral", "~", "text-muted-foreground"),
  low: moodOption("low", "-", "text-amber-500"),
  rough: moodOption("rough", "--", "text-red-500"),
};

function moodOption(level: MoodLevel, icon: string, colorClass: string): Mood {
  return {
    level,
    get label() {
      return moodLabel(level);
    },
    icon,
    colorClass,
  };
}
