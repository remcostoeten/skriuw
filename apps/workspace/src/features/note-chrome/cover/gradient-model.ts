import { t } from "@/shared/i18n/translate";
export type CoverGradient = {
  id: string;
  label: string;
  css: string;
};

function blend(from: string, to: string, angle: number): string {
  return `linear-gradient(${angle}deg, ${from}, ${to})`;
}

const RED = "#d2555a";
const ORANGE = "#d3803f";
const AMBER = "#c9a13c";
const GREEN = "#4d9d6e";
const TEAL = "#3f9d99";
const BLUE = "#5589cf";
const VIOLET = "#8a79ce";
const PINK = "#c66c98";
const SLATE = "#6b7280";

/**
 * The gradients a cover may name. Ids mirror `COVER_GRADIENT_IDS` in
 * `skriuw-domain`, which is the trust boundary: a workspace stores the id, and
 * only this table turns one into paint.
 */
export const COVER_GRADIENTS: readonly CoverGradient[] = [
  {
    id: "slate",
    get label() {
      return t("noteChrome.gradientSlate");
    },
    css: blend(SLATE, "#9aa2ad", 135),
  },
  {
    id: "crimson",
    get label() {
      return t("noteChrome.gradientCrimson");
    },
    css: blend(RED, ORANGE, 135),
  },
  {
    id: "sunset",
    get label() {
      return t("noteChrome.gradientSunset");
    },
    css: blend(ORANGE, AMBER, 135),
  },
  {
    id: "gold",
    get label() {
      return t("noteChrome.gradientGold");
    },
    css: blend(AMBER, GREEN, 135),
  },
  {
    id: "meadow",
    get label() {
      return t("noteChrome.gradientMeadow");
    },
    css: blend(GREEN, TEAL, 135),
  },
  {
    id: "lagoon",
    get label() {
      return t("noteChrome.gradientLagoon");
    },
    css: blend(TEAL, BLUE, 135),
  },
  {
    id: "ocean",
    get label() {
      return t("noteChrome.gradientOcean");
    },
    css: blend(BLUE, VIOLET, 135),
  },
  {
    id: "dusk",
    get label() {
      return t("noteChrome.gradientDusk");
    },
    css: blend(VIOLET, PINK, 135),
  },
  {
    id: "bloom",
    get label() {
      return t("noteChrome.gradientBloom");
    },
    css: blend(PINK, RED, 135),
  },
  {
    id: "aurora",
    get label() {
      return t("noteChrome.gradientAurora");
    },
    css: blend(GREEN, VIOLET, 115),
  },
  {
    id: "midnight",
    get label() {
      return t("noteChrome.gradientMidnight");
    },
    css: blend(BLUE, SLATE, 160),
  },
  {
    id: "orchid",
    get label() {
      return t("noteChrome.gradientOrchid");
    },
    css: blend(VIOLET, BLUE, 115),
  },
];

const BY_ID = new Map(COVER_GRADIENTS.map((gradient) => [gradient.id, gradient]));

/**
 * Resolves a stored gradient id to its paint. An id this build does not know —
 * a workspace written by a newer version, or a corrupted row — resolves to
 * nothing so the cover falls back to plain chrome instead of injecting the
 * unrecognised value into a style attribute.
 */
export function coverGradientCss(id: string | null | undefined): string | null {
  if (id === null || id === undefined) {
    return null;
  }
  return BY_ID.get(id)?.css ?? null;
}

export function isCoverGradientId(id: string): boolean {
  return BY_ID.has(id);
}
