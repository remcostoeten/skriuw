import { t } from "@/shared/i18n/translate";
import { BUILTIN_THEMES, builtinThemeLabel } from "@skriuw/theme";

export type ThemeOption = {
  id: string;
  label: string;
};

/**
 * Below this width a fly-out submenu has nowhere to land: the menu already
 * spans most of the viewport, so a second panel beside it would be pushed back
 * over its own trigger. Compact mode swaps the fly-outs for in-place panels.
 * Matches the breakpoint the settings dialog collapses at.
 */
export const COMPACT_MENU_QUERY = "(max-width: 620px)";

export type AccountMenuPanel = "root" | "appearance" | "transfer";

const PANEL_TITLES: Record<AccountMenuPanel, string> = {
  get root() {
    return t("navigation.account");
  },
  get appearance() {
    return t("navigation.appearance");
  },
  get transfer() {
    return t("navigation.importAndExport");
  },
};

/** Heading for a compact menu panel, reused as the label of its back row. */
export function accountMenuPanelTitle(panel: AccountMenuPanel): string {
  return PANEL_TITLES[panel];
}

/**
 * Theme list flattened for a menu: grouped palettes contribute one row per
 * variant, because a menu has no room for the settings picker's swatch cards.
 */
export function themeMenuOptions(): readonly ThemeOption[] {
  return BUILTIN_THEMES.map((theme) => ({ id: theme.id, label: builtinThemeLabel(theme) }));
}

/** Label of the applied theme, or the raw id when a stored theme no longer exists. */
export function activeThemeLabel(theme: string): string {
  return themeMenuOptions().find((option) => option.id === theme)?.label ?? theme;
}
