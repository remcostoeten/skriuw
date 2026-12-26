import { t } from "@/shared/i18n/translate";
import { KeyboardIcon } from "@/shared/icons/static";
import { hasCoarsePointer } from "@/shared/viewport/queries";
import type { AppCommand } from "./registry";

export function commandPaletteCommand(togglePalette: () => void): AppCommand {
  return {
    id: "toggle-command-palette",
    get label() {
      return t("shortcutActions.toggleCommandPalette");
    },
    group: "General",
    shortcut: "toggleCommandPalette",
    visible: () => false,
    run: togglePalette,
  };
}

export function shortcutHelpCommand(showShortcutHelp: () => void): AppCommand {
  return {
    id: "show-shortcut-help",
    get label() {
      return t("shortcutActions.showShortcutHelp");
    },
    group: "General",
    keywords: ["cheat sheet", "keybindings", "help"],
    icon: <KeyboardIcon size={15} />,
    shortcut: "showShortcutHelp",
    visible: () => !hasCoarsePointer(),
    run: showShortcutHelp,
  };
}
