import { t } from "@/shared/i18n/translate";
import { isLanguagePreference, type LanguagePreference } from "@/shared/i18n/language";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import { isCalendarView, type CalendarViewName } from "@skriuw/renderer-core/calendar/route";
import { BUILTIN_THEMES, builtinThemeLabel, resolveTheme } from "@skriuw/theme";
import { hasCoarsePointer } from "@/shared/viewport/queries";
import type { ShortcutActionId } from "@/commands/definitions";
import {
  PALETTE_DENSITY_OPTIONS,
  PALETTE_SIZE_OPTIONS,
  type PaletteDensity,
  type PaletteSize,
} from "@/commands/palette-options";

export const THEME_OPTIONS = BUILTIN_THEMES.map((theme) => ({
  value: theme.id,
  label: builtinThemeLabel(theme),
}));

export const EDITOR_FONT_OPTIONS = [
  {
    value: "inter",
    get label() {
      return t("settings.sans");
    },
  },
  {
    value: "serif",
    get label() {
      return t("settings.serif");
    },
  },
  {
    value: "mono",
    get label() {
      return t("settings.mono");
    },
  },
] as const;

export const EDITOR_LINE_HEIGHT_OPTIONS = [
  {
    value: "cozy",
    get label() {
      return t("settings.cozy");
    },
  },
  {
    value: "comfortable",
    get label() {
      return t("settings.comfortable");
    },
  },
  {
    value: "relaxed",
    get label() {
      return t("settings.relaxed");
    },
  },
] as const;

export const VIM_CURSOR_STYLE_OPTIONS = [
  {
    value: "block",
    get label() {
      return t("settings.cursorBlock");
    },
  },
  {
    value: "underline",
    get label() {
      return t("settings.cursorUnderline");
    },
  },
  {
    value: "bar",
    get label() {
      return t("settings.cursorBar");
    },
  },
] as const;

export const REMOTE_IMPORT_IMAGE_OPTIONS = [
  {
    value: "ask",
    get label() {
      return t("settings.askNextImport");
    },
  },
  {
    value: "download",
    get label() {
      return t("settings.downloadDuringImport");
    },
  },
  {
    value: "block",
    get label() {
      return t("settings.keepBlocked");
    },
  },
] as const;

export type RemoteImportImages = (typeof REMOTE_IMPORT_IMAGE_OPTIONS)[number]["value"];

export type VimCursorStyle = (typeof VIM_CURSOR_STYLE_OPTIONS)[number]["value"];

export const DEFAULT_AUTO_LOCK_MINUTES = 5;

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  settingsVersion: 1,
  theme: "midnight",
  compactSidebar: false,
  showTreeGuides: false,
  showPageIcons: true,
  animatedIcons: true,
  rememberLastNote: true,
  editorFont: "inter",
  editorLineHeight: "comfortable",
  showLineNumbers: true,
  editorPlaceholder: "Start writing...",
  editorDefaultRawMode: false,
  blockDragHandle: true,
  editorLineNumbers: false,
  calendarPreview: false,
  vimMode: false,
  vimCursorStyle: "block",
  vimCursorBlink: false,
  typewriterScrolling: false,
  focusDimParagraphs: false,
  openNotesInTabs: false,
  showToasts: true,
  openLinksInApp: false,
  aiEnabled: false,
  aiJournalTitles: false,
  autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
  lockOnBlur: false,
  paletteDensity: "normal",
  paletteSize: "default",
  remoteImportImages: "ask",
  facehashAvatar: true,
  language: "system",
};

export type SettingsViewModel = {
  theme: string;
  compactSidebar: boolean;
  showTreeGuides: boolean;
  animatedIcons: boolean;
  rememberLastNote: boolean;
  editorFont: string;
  editorLineHeight: string;
  editorPlaceholder: string;
  editorDefaultRawMode: boolean;
  blockDragHandle: boolean;
  editorLineNumbers: boolean;
  calendarPreview: boolean;
  showLineNumbers: boolean;
  vimMode: boolean;
  vimCursorStyle: VimCursorStyle;
  vimCursorBlink: boolean;
  typewriterScrolling: boolean;
  focusDimParagraphs: boolean;
  openNotesInTabs: boolean;
  showToasts: boolean;
  openLinksInApp: boolean;
  aiEnabled: boolean;
  /** Minutes of inactivity before locked notes close again; zero means never. */
  autoLockMinutes: number;
  lockOnBlur: boolean;
  paletteDensity: PaletteDensity;
  paletteSize: PaletteSize;
  remoteImportImages: RemoteImportImages;
  facehashAvatar: boolean;
  language: LanguagePreference;
};

export type EditableSettings = SettingsViewModel;

function supportedValue(
  value: string,
  options: readonly { value: string }[],
  fallback: string,
): string {
  return options.some((option) => option.value === value) ? value : fallback;
}

export function projectSettings(settings: WorkspaceSettings): SettingsViewModel {
  return {
    theme: resolveTheme(settings.theme).id,
    compactSidebar: settings.compactSidebar,
    showTreeGuides: settings.showTreeGuides === true,
    animatedIcons: usesAnimatedIcons(settings),
    rememberLastNote: settings.rememberLastNote,
    editorFont: supportedValue(
      settings.editorFont,
      EDITOR_FONT_OPTIONS,
      DEFAULT_WORKSPACE_SETTINGS.editorFont,
    ),
    editorLineHeight: supportedValue(
      settings.editorLineHeight,
      EDITOR_LINE_HEIGHT_OPTIONS,
      DEFAULT_WORKSPACE_SETTINGS.editorLineHeight,
    ),
    editorPlaceholder: settings.editorPlaceholder,
    editorDefaultRawMode: settings.editorDefaultRawMode === true,
    blockDragHandle: usesBlockDragHandle(settings),
    editorLineNumbers: showsEditorLineNumbers(settings),
    calendarPreview: showsCalendar(settings),
    showLineNumbers: settings.showLineNumbers === true,
    vimMode: settings.vimMode === true,
    vimCursorStyle: vimCursorStyle(settings),
    vimCursorBlink: vimCursorBlinks(settings),
    typewriterScrolling: usesTypewriterScrolling(settings),
    focusDimParagraphs: dimsFocusParagraphs(settings),
    openNotesInTabs: settings.openNotesInTabs === true,
    showToasts: showsToasts(settings),
    openLinksInApp: opensLinksInApp(settings),
    aiEnabled: settings.aiEnabled === true,
    autoLockMinutes: autoLockMinutes(settings),
    lockOnBlur: locksOnBlur(settings),
    paletteDensity: paletteDensity(settings),
    paletteSize: paletteSize(settings),
    remoteImportImages: remoteImportImages(settings),
    facehashAvatar: usesFacehashAvatar(settings),
    language: languagePreference(settings),
  };
}

const DEFAULT_SETTINGS_VIEW = projectSettings(DEFAULT_WORKSPACE_SETTINGS);

function isPreferenceField(field: string): field is keyof SettingsViewModel {
  return field in DEFAULT_SETTINGS_VIEW;
}

const PREFERENCE_FIELDS = Object.keys(DEFAULT_SETTINGS_VIEW).filter(isPreferenceField);

/**
 * @name settingDiffersFromDefault
 * @description Whether one preference holds a value other than the one a reset
 * restores, so the settings page can mark the rows a reset would change.
 *
 * @example
 * settingDiffersFromDefault(settings, "compactSidebar"); // true once turned on
 */
export function settingDiffersFromDefault(
  settings: SettingsViewModel,
  field: keyof SettingsViewModel,
): boolean {
  return !Object.is(settings[field], DEFAULT_SETTINGS_VIEW[field]);
}

/**
 * @name changedPreferenceCount
 * @description Counts the preferences that differ from their defaults.
 *
 * @example
 * changedPreferenceCount(projectSettings(DEFAULT_WORKSPACE_SETTINGS)); // 0
 */
export function changedPreferenceCount(settings: SettingsViewModel): number {
  return PREFERENCE_FIELDS.filter((field) => settingDiffersFromDefault(settings, field)).length;
}

/**
 * Whether both editors run modal Vim keybindings. Off unless explicitly turned
 * on, so a workspace written before the setting existed keeps ordinary typing.
 * Off on a touch screen too, while the stored choice is kept for devices with
 * a keyboard.
 */
export function usesVimMode(settings: WorkspaceSettings): boolean {
  return settings.vimMode === true && !hasCoarsePointer();
}

/**
 * @name usesTypewriterScrolling
 * @description Whether both editors keep the caret line vertically centred
 * while typing. Off unless explicitly turned on.
 *
 * @example
 * createTypewriterPlugin({ enabled: () => usesTypewriterScrolling(settings), scrollContainer });
 */
export function usesTypewriterScrolling(settings: WorkspaceSettings): boolean {
  return settings["typewriterScrolling"] === true;
}

/**
 * @name dimsFocusParagraphs
 * @description Whether focus mode dims every block except the one holding the
 * caret. Off unless explicitly turned on.
 *
 * @example
 * createFocusDimPlugin(() => dimsFocusParagraphs(store.getState().settings));
 */
export function dimsFocusParagraphs(settings: WorkspaceSettings): boolean {
  return settings["focusDimParagraphs"] === true;
}

/**
 * @name showsEditorLineNumbers
 * @description Whether the rendered editor numbers its lines in the left
 * margin. Off unless explicitly turned on. The raw Markdown editor has its own
 * `showLineNumbers` setting.
 *
 * @example
 * createLineNumbersPlugin({ enabled: () => showsEditorLineNumbers(settings), firstNumber });
 */
export function showsEditorLineNumbers(settings: WorkspaceSettings): boolean {
  return settings["editorLineNumbers"] === true;
}

/**
 * @name showsCalendar
 * @description Whether the Journal rail item opens the calendar preview. Off
 * unless explicitly turned on.
 *
 * @example
 * const route = showsCalendar(settings) ? "calendar" : "journal";
 */
export function showsCalendar(settings: WorkspaceSettings): boolean {
  return settings["calendarPreview"] === true;
}

/**
 * @name calendarLastView
 * @description The calendar view opened last on this device, week when none
 * is stored or the stored value is unknown.
 *
 * @example
 * calendarHash(calendarLastView(settings), todayKey());
 */
export function calendarLastView(settings: WorkspaceSettings): CalendarViewName {
  const stored = settings["calendarLastView"];
  return typeof stored === "string" && isCalendarView(stored) ? stored : "week";
}

/**
 * @name calendarDefaultId
 * @description The calendar new events go to, or null for the local calendar.
 *
 * @example
 * const target = calendarDefaultId(settings) ?? localCalendarId;
 */
export function calendarDefaultId(settings: WorkspaceSettings): string | null {
  const stored = settings["calendarDefaultId"];
  return typeof stored === "string" && stored !== "" ? stored : null;
}

/**
 * @name calendarDefaultReminders
 * @description Minutes before the start that new events remind at.
 *
 * @example
 * const reminders = calendarDefaultReminders(settings);
 */
export function calendarDefaultReminders(settings: WorkspaceSettings): number[] {
  const stored = settings["calendarDefaultReminders"];
  return Array.isArray(stored)
    ? stored.filter((value): value is number => Number.isInteger(value))
    : [];
}

/**
 * @name calendarHiddenIds
 * @description Calendars hidden from the views on this device.
 *
 * @example
 * const shown = calendars.filter((calendar) => !calendarHiddenIds(settings).includes(calendar.id));
 */
export function calendarHiddenIds(settings: WorkspaceSettings): string[] {
  const stored = settings["calendarHiddenIds"];
  return Array.isArray(stored)
    ? stored.filter((value): value is string => typeof value === "string")
    : [];
}

export function vimCursorStyle(settings: WorkspaceSettings): VimCursorStyle {
  const value = settings["vimCursorStyle"];
  return VIM_CURSOR_STYLE_OPTIONS.some((option) => option.value === value)
    ? (value as VimCursorStyle)
    : "block";
}

export function paletteDensity(settings: WorkspaceSettings): PaletteDensity {
  const value = settings["paletteDensity"];
  return PALETTE_DENSITY_OPTIONS.some((option) => option.value === value)
    ? (value as PaletteDensity)
    : "normal";
}

/**
 * @name paletteSize
 * @description How large the command palette opens on wide screens. Unknown or
 * missing values fall back to the default size.
 *
 * @example
 * <CommandPalette size={paletteSize(state.settings)} />
 */
export function paletteSize(settings: WorkspaceSettings): PaletteSize {
  const value = settings["paletteSize"];
  return PALETTE_SIZE_OPTIONS.some((option) => option.value === value)
    ? (value as PaletteSize)
    : "default";
}

/**
 * What imports do with remote images in Markdown. Workspaces written before the
 * setting existed have no key and ask on the next import that contains one.
 */
export function remoteImportImages(settings: WorkspaceSettings): RemoteImportImages {
  const value = settings["remoteImportImages"];
  return REMOTE_IMPORT_IMAGE_OPTIONS.some((option) => option.value === value)
    ? (value as RemoteImportImages)
    : "ask";
}

/**
 * @name languagePreference
 * @description The chosen interface language. Workspaces written before the
 * setting existed, and unknown values, follow the device.
 *
 * @example
 * applyLanguage(languagePreference(settings));
 */
export function languagePreference(settings: WorkspaceSettings): LanguagePreference {
  const value = settings["language"];
  return isLanguagePreference(value) ? value : "system";
}

export function vimCursorBlinks(settings: WorkspaceSettings): boolean {
  return settings["vimCursorBlink"] === true;
}

export function autoLockMinutes(settings: WorkspaceSettings): number {
  const value: unknown = settings.autoLockMinutes;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_AUTO_LOCK_MINUTES;
  }
  return value;
}

export function locksOnBlur(settings: WorkspaceSettings): boolean {
  return settings.lockOnBlur === true;
}

export function showsToasts(settings: WorkspaceSettings): boolean {
  return settings.showToasts !== false;
}

/**
 * Whether links open in Skriuw's own browser window instead of the system
 * browser. Off unless explicitly turned on, so workspaces written before the
 * setting existed keep handing links to the operating system.
 */
export function opensLinksInApp(settings: WorkspaceSettings): boolean {
  return settings.openLinksInApp === true;
}

/**
 * Workspaces written before this setting existed have no `animatedIcons` key,
 * and animation is the default, so only an explicit `false` turns it off.
 */
export function usesAnimatedIcons(settings: WorkspaceSettings): boolean {
  return settings.animatedIcons !== false;
}

/**
 * Whether the signed-in account shows a generated Facehash face instead of its
 * initials. Workspaces written before the setting existed have no key, and the
 * face is the default, so only an explicit `false` brings the initials back.
 */
export function usesFacehashAvatar(settings: WorkspaceSettings): boolean {
  return settings.facehashAvatar !== false;
}

/**
 * Whether hovering a top-level block reveals the gutter that drags it to a new
 * position, inserts below it, and opens its actions. Workspaces written before
 * the setting existed have no key and kept the gutter, so only an explicit
 * `false` removes it. Every action the gutter offers stays reachable from the
 * keyboard (Alt-Arrow, slash menu, block context menu) when it is off.
 */
export function usesBlockDragHandle(settings: WorkspaceSettings): boolean {
  return settings.blockDragHandle !== false;
}

export function changeSetting<K extends keyof EditableSettings>(
  settings: WorkspaceSettings,
  field: K,
  value: EditableSettings[K],
): WorkspaceSettings {
  return { ...settings, [field]: value };
}

function rawShortcutOverrides(settings: WorkspaceSettings): Record<string, unknown> {
  const value = settings["shortcutOverrides"];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

export function changeShortcutOverride(
  settings: WorkspaceSettings,
  actionId: ShortcutActionId,
  combo: string | null,
): WorkspaceSettings {
  return {
    ...settings,
    shortcutOverrides: {
      ...rawShortcutOverrides(settings),
      [actionId]: combo,
    },
  };
}

export function resetShortcutOverrides(
  settings: WorkspaceSettings,
  actionIds: readonly ShortcutActionId[],
): WorkspaceSettings {
  const overrides = rawShortcutOverrides(settings);
  const remaining: Record<string, unknown> = {};
  let removed = false;
  for (const [key, value] of Object.entries(overrides)) {
    if ((actionIds as readonly string[]).includes(key)) {
      removed = true;
      continue;
    }
    remaining[key] = value;
  }
  if (!removed) {
    return settings;
  }
  return { ...settings, shortcutOverrides: remaining };
}

export function resetShortcutOverride(
  settings: WorkspaceSettings,
  actionId: ShortcutActionId,
): WorkspaceSettings {
  const overrides = rawShortcutOverrides(settings);
  if (!(actionId in overrides)) {
    return settings;
  }
  const { [actionId]: _removed, ...remaining } = overrides;
  return { ...settings, shortcutOverrides: remaining };
}
