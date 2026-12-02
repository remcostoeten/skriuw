import type { CalendarColor } from "@skriuw/renderer-core/contracts/workspace";

export const CALENDAR_COLORS: readonly { value: CalendarColor; label: string }[] = [
  { value: "blue", label: "Blue" },
  { value: "teal", label: "Teal" },
  { value: "green", label: "Green" },
  { value: "amber", label: "Amber" },
  { value: "orange", label: "Orange" },
  { value: "red", label: "Red" },
  { value: "pink", label: "Pink" },
  { value: "purple", label: "Purple" },
  { value: "gray", label: "Gray" },
];

const CHIP: Record<string, string> = {
  gray: "bg-project-gray/15 text-foreground border-project-gray",
  red: "bg-project-red/15 text-foreground border-project-red",
  orange: "bg-project-orange/15 text-foreground border-project-orange",
  amber: "bg-project-amber/15 text-foreground border-project-amber",
  green: "bg-project-green/15 text-foreground border-project-green",
  teal: "bg-project-teal/15 text-foreground border-project-teal",
  blue: "bg-project-blue/15 text-foreground border-project-blue",
  purple: "bg-project-purple/15 text-foreground border-project-purple",
  pink: "bg-project-pink/15 text-foreground border-project-pink",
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
