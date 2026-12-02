import { MOOD_LABELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import type { TokenName } from "@skriuw/theme/tokens";

export type Mood = {
  level: MoodLevel;
  label: string;
  icon: string;
  /** Generated theme token the bar and the glyph take their colour from (R-A5). */
  token: TokenName;
};

/**
 * The same five levels, labels and glyphs the desktop journal offers
 * (`apps/workspace/src/features/journal/model.ts`). Only the colour differs in kind: the
 * desktop carries a Tailwind class and the shell carries a generated token,
 * because React Native has no stylesheet to name.
 */
export const MOOD_OPTIONS: Record<MoodLevel, Mood> = {
  great: { level: "great", label: MOOD_LABELS.great, icon: "++", token: "mood-great" },
  good: { level: "good", label: MOOD_LABELS.good, icon: "+", token: "mood-good" },
  neutral: { level: "neutral", label: MOOD_LABELS.neutral, icon: "~", token: "mood-neutral" },
  low: { level: "low", label: MOOD_LABELS.low, icon: "-", token: "mood-low" },
  rough: { level: "rough", label: MOOD_LABELS.rough, icon: "--", token: "mood-rough" },
};
