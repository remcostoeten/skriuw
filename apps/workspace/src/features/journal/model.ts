import { MOOD_LABELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";

export type Mood = {
  level: MoodLevel;
  label: string;
  icon: string;
  colorClass: string;
};

export const MOOD_OPTIONS: Record<MoodLevel, Mood> = {
  great: { level: "great", label: MOOD_LABELS.great, icon: "++", colorClass: "text-emerald-500" },
  good: { level: "good", label: MOOD_LABELS.good, icon: "+", colorClass: "text-teal-500" },
  neutral: {
    level: "neutral",
    label: MOOD_LABELS.neutral,
    icon: "~",
    colorClass: "text-muted-foreground",
  },
  low: { level: "low", label: MOOD_LABELS.low, icon: "-", colorClass: "text-amber-500" },
  rough: { level: "rough", label: MOOD_LABELS.rough, icon: "--", colorClass: "text-red-500" },
};
