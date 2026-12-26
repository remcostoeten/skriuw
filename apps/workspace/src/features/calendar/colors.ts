import type { CalendarColor } from "@skriuw/renderer-core/contracts/workspace";
import { t } from "@/shared/i18n/translate";

export const CALENDAR_COLORS: readonly { value: CalendarColor; label: string }[] = [
  {
    value: "blue",
    get label() {
      return t("calendar.colorBlue");
    },
  },
  {
    value: "teal",
    get label() {
      return t("calendar.colorTeal");
    },
  },
  {
    value: "green",
    get label() {
      return t("calendar.colorGreen");
    },
  },
  {
    value: "amber",
    get label() {
      return t("calendar.colorAmber");
    },
  },
  {
    value: "orange",
    get label() {
      return t("calendar.colorOrange");
    },
  },
  {
    value: "red",
    get label() {
      return t("calendar.colorRed");
    },
  },
  {
    value: "pink",
    get label() {
      return t("calendar.colorPink");
    },
  },
  {
    value: "purple",
    get label() {
      return t("calendar.colorPurple");
    },
  },
  {
    value: "gray",
    get label() {
      return t("calendar.colorGray");
    },
  },
];

const CHIP: Record<string, string> = {
  gray: "bg-project-gray/12 text-foreground border border-project-gray/30 hover:bg-project-gray/20",
  red: "bg-project-red/12 text-foreground border border-project-red/30 hover:bg-project-red/20",
  orange:
    "bg-project-orange/12 text-foreground border border-project-orange/30 hover:bg-project-orange/20",
  amber:
    "bg-project-amber/12 text-foreground border border-project-amber/30 hover:bg-project-amber/20",
  green:
    "bg-project-green/12 text-foreground border border-project-green/30 hover:bg-project-green/20",
  teal: "bg-project-teal/12 text-foreground border border-project-teal/30 hover:bg-project-teal/20",
  blue: "bg-project-blue/12 text-foreground border border-project-blue/30 hover:bg-project-blue/20",
  purple:
    "bg-project-purple/12 text-foreground border border-project-purple/30 hover:bg-project-purple/20",
  pink: "bg-project-pink/12 text-foreground border border-project-pink/30 hover:bg-project-pink/20",
};

const INK: Record<string, string> = {
  gray: "text-project-gray",
  red: "text-project-red",
  orange: "text-project-orange",
  amber: "text-project-amber",
  green: "text-project-green",
  teal: "text-project-teal",
  blue: "text-project-blue",
  purple: "text-project-purple",
  pink: "text-project-pink",
};

const DOT: Record<string, string> = {
  gray: "bg-project-gray",
  red: "bg-project-red",
  orange: "bg-project-orange",
  amber: "bg-project-amber",
  green: "bg-project-green",
  teal: "bg-project-teal",
  blue: "bg-project-blue",
  purple: "bg-project-purple",
  pink: "bg-project-pink",
};

export function chipClass(color: string | undefined): string {
  return CHIP[color ?? "blue"] ?? CHIP["blue"]!;
}

export function dotClass(color: string | undefined): string {
  return DOT[color ?? "blue"] ?? DOT["blue"]!;
}

export function inkClass(color: string | undefined): string {
  return INK[color ?? "blue"] ?? INK["blue"]!;
}
