import { t } from "@/shared/i18n/translate";
export const PALETTE_DENSITY_OPTIONS = [
  {
    value: "compact",
    get label() {
      return t("settings.paletteCompact");
    },
  },
  {
    value: "normal",
    get label() {
      return t("settings.paletteNormal");
    },
  },
  {
    value: "spacious",
    get label() {
      return t("settings.paletteSpacious");
    },
  },
] as const;

export type PaletteDensity = (typeof PALETTE_DENSITY_OPTIONS)[number]["value"];

export const PALETTE_SIZE_OPTIONS = [
  {
    value: "default",
    get label() {
      return t("settings.paletteDefault");
    },
  },
  {
    value: "roomy",
    get label() {
      return t("settings.paletteRoomy");
    },
  },
  {
    value: "large",
    get label() {
      return t("settings.paletteLarge");
    },
  },
] as const;

export type PaletteSize = (typeof PALETTE_SIZE_OPTIONS)[number]["value"];
