import { t } from "@/shared/i18n/translate";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { AppCommand } from "@/commands/registry";
import { updateSetting } from "@/features/settings/update-settings";
import { MicIcon, PaletteIcon, SettingsIcon } from "@/shared/icons/static";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import type { SectionId } from "./sections";
import { BUILTIN_THEMES, builtinThemeLabel } from "@skriuw/theme";

type ThemeChoice = {
  id: string;
  label: string;
  swatchFrom: string;
  swatchTo: string;
};

/**
 * Every selectable theme, with variants flattened into standalone choices so
 * the palette offers "Catppuccin Latte" directly instead of a nested picker.
 */
function themeChoices(): ThemeChoice[] {
  return BUILTIN_THEMES.map((theme) => ({
    id: theme.id,
    label: builtinThemeLabel(theme),
    swatchFrom: theme.swatchFrom,
    swatchTo: theme.swatchTo,
  }));
}

function themeCommands(store: RendererStore): AppCommand[] {
  return themeChoices().map((choice) => ({
    id: `set-theme-${choice.id}`,
    label: t("settings.themeCommand", { label: choice.label }),
    group: "View",
    family: "Themes",
    keywords: ["theme", "appearance", "color", "switch"],
    icon: (
      <span
        aria-hidden
        className="block size-[13px] rounded-full border border-border/60"
        style={{
          background: `linear-gradient(135deg, ${choice.swatchFrom}, ${choice.swatchTo})`,
        }}
      />
    ),
    run: () => updateSetting(store, "theme", choice.id),
  }));
}

export function settingsCommands(
  store: RendererStore,
  openSettings: () => void,
  openSettingsAt: (section: SectionId) => void,
): AppCommand[] {
  return [
    {
      id: "open-settings",
      label: t("settings.openSettings"),
      group: "General",
      keywords: ["preferences"],
      icon: <SettingsIcon size={15} />,
      shortcut: "openSettings",
      run: openSettings,
    },
    {
      id: "open-theme-settings",
      label: t("settings.themeSettings"),
      group: "General",
      keywords: ["theme", "appearance", "color", "dark", "light", "preferences"],
      icon: <PaletteIcon size={15} />,
      run: () => openSettingsAt("appearance"),
    },
    ...(hasTauriRuntime()
      ? [
          {
            id: "open-dictation-settings",
            label: t("settings.dictationSettings"),
            group: "General",
            keywords: [
              "voice",
              "speech to text",
              "audio",
              "microphone",
              "transcription model",
              "whisper",
              "download model",
            ],
            icon: <MicIcon size={15} />,
            run: () => openSettingsAt("dictation"),
          },
        ]
      : []),
    ...themeCommands(store),
  ];
}
