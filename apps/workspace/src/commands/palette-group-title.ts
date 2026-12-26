import { t } from "@/shared/i18n/translate";
import { shortcutGroupTitle } from "./definitions";

type PaletteGroupKey =
  | "commands.groupActions"
  | "commands.groupRecent"
  | "commands.groupRecentNotes"
  | "commands.groupNotes"
  | "commands.groupContent"
  | "commands.groupTags"
  | "commands.groupPeople"
  | "commands.groupThemes";

const PALETTE_GROUP_TITLES: ReadonlyMap<string, PaletteGroupKey> = new Map([
  ["Actions", "commands.groupActions"],
  ["Recent", "commands.groupRecent"],
  ["Recent notes", "commands.groupRecentNotes"],
  ["Notes", "commands.groupNotes"],
  ["Content", "commands.groupContent"],
  ["Tags", "commands.groupTags"],
  ["People", "commands.groupPeople"],
  ["Themes", "commands.groupThemes"],
]);

/**
 * @name paletteGroupTitle
 * @description The shown name of a palette group or family. The stored name
 * stays English, because ranking and scoping are built from it.
 *
 * @example
 * paletteGroupTitle("Recent notes"); // "Recente notities" in Dutch
 */
export function paletteGroupTitle(group: string): string {
  const key = PALETTE_GROUP_TITLES.get(group);
  return key ? t(key) : shortcutGroupTitle(group);
}
