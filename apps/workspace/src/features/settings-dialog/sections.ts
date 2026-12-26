import {
  DatabaseIcon,
  FileTextIcon,
  ImageIcon,
  InfoIcon,
  KeyboardIcon,
  LockIcon,
  MicIcon,
  SettingsIcon,
  StarIcon,
  UserIcon,
  WaypointsIcon,
} from "@/shared/icons/static";
import { settingsCopy } from "@/shared/ui/settings-copy";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { SETTINGS_SEARCH_COPY } from "./search-copy.generated";

export type SectionProps = {
  store: RendererStore;
};

export const SECTIONS = [
  {
    id: "appearance",
    summary: settingsCopy.appearance.chooseHowTheWorkspaceLooksAnd,
    label: "General",
    description: "Appearance and workspace preferences",
    searchText:
      "appearance general color midnight paper embers mocha rose pine catppuccin gruvbox tokyo night day light compact sidebar tree guides indent animated icons animation hover accessibility remember last note startup notifications toasts workspace reset preferences advanced command palette size roomy large spacious",
    icon: SettingsIcon,
  },
  {
    id: "editor",
    summary: settingsCopy.editor.tuneTheWritingSurfaceWithoutChanging,
    label: "Editor",
    description: "Fonts, writing, and editing",
    searchText:
      "font typography sans serif mono line spacing cozy comfortable relaxed empty note prompt placeholder writing journal daily word goal target count streak",
    icon: FileTextIcon,
  },
  {
    id: "ai",
    summary: settingsCopy.ai.chooseAModelForWritingTools,
    label: "AI",
    description: "Providers and writing tools",
    searchText:
      "artificial intelligence providers models writing tools prompts prompt library built-in custom system prompt rewrite improve grammar shorten lengthen tone simplify translate summarize title outline continue duplicate reset modified default model switcher ollama anthropic claude openai gpt openrouter gemini groq local remote playground prompt test stream usage history runs tokens token count cost spend estimate estimated retention prune clear history metadata only voice dictation dictate speech microphone transcribe transcription whisper",
    icon: StarIcon,
    desktopOnly: true,
  },
  {
    id: "dictation",
    summary: settingsCopy.dictation.speakIntoANoteAndChoose,
    label: "Dictation",
    description: "Voice to text, models and output style",
    searchText:
      "voice dictation dictate speech to text stt microphone mic talk speak audio record transcribe transcription whisper parakeet offline local model download output style spelling to-do todo list prompt",
    icon: MicIcon,
    desktopOnly: true,
  },
  {
    id: "agents",
    summary: settingsCopy.agents.letCodingAgentsReadAndOrganise,
    label: "Agents",
    description: "MCP access for Claude Code and other agents",
    searchText:
      "agents agent access mcp model context protocol claude code codex cursor automation api server token port connect external outside tasks boards databases web clipper browser extension",
    icon: WaypointsIcon,
    desktopOnly: true,
  },
  {
    id: "shortcuts",
    summary: settingsCopy.shortcuts.clickAShortcutThenPressA,
    label: "Shortcuts",
    description: "Keyboard bindings",
    searchText: `keys hotkeys remap commands ${SHORTCUT_DEFINITIONS.map((definition) => `${definition.label} ${definition.group} ${definition.description ?? ""}`).join(" ")}`,
    icon: KeyboardIcon,
    keyboardOnly: true,
  },
  {
    id: "media",
    summary: "Images stored in this workspace.",
    label: "Media",
    description: "Images stored in this workspace",
    searchText:
      "media library images pictures photos png jpeg gif webp blobs attachments unused delete remove usage notes gallery",
    icon: ImageIcon,
    desktopOnly: true,
  },
  {
    id: "account",
    summary: settingsCopy.account.signInForCloudCapabilitiesYour,
    placement: "bottom",
    label: "Account & sync",
    description: "Cloud sign-in and workspace sync",
    searchText:
      "account cloud sign in sign up register email password session sync blocked changes recovery",
    icon: UserIcon,
  },
  {
    id: "lock",
    summary: settingsCopy.lock.lockSingleNotesOrWholeFolders,
    placement: "bottom",
    label: "Privacy & lock",
    description: "Lock notes behind a PIN or passphrase",
    searchText:
      "lock locked notes pin passcode passphrase password privacy private protect encrypt auto-lock relock hint recovery code forgot",
    icon: LockIcon,
  },
  {
    id: "data",
    summary: settingsCopy.data.importsStoragePortableArchivesBackupsAnd,
    placement: "bottom",
    label: "Data & recovery",
    description: "Storage, imports, backups, and recovery",
    searchText:
      "ocr image text screenshot search database storage local file manager workspace path export import archive backup restore recovery rollback safety snapshot clear delete erase all data reset",
    icon: DatabaseIcon,
  },
  {
    id: "about",
    summary: settingsCopy.about.versionDetailsUpdatesAndWhereTo,
    placement: "bottom",
    label: "About",
    description: "Version, updates, and links",
    searchText:
      "about version build update check for updates release changelog repository source github report issue bug feedback license help",
    icon: InfoIcon,
  },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

export type SettingsSection = {
  id: SectionId;
  label: string;
  description: string;
  summary: string;
  searchText: string;
  copy: readonly string[];
  icon: (typeof SECTIONS)[number]["icon"];
  desktopOnly?: boolean;
  keyboardOnly?: boolean;
  placement?: SectionPlacement;
};

export type SectionPlacement = "top" | "bottom";

export const SECTION_GROUP_LABELS: Record<SectionPlacement, string> = {
  top: "Workspace",
  bottom: "Account and safety",
};

export type SectionGroups = {
  top: SettingsSection[];
  bottom: SettingsSection[];
};

/**
 * Splits the visible sections into the two sidebar groups. Preferences that
 * shape everyday writing sit at the top; account, safety, storage, and app
 * information sit at the bottom so the sidebar reads as two short lists.
 */
export function groupSettingsSections(sections: readonly SettingsSection[]): SectionGroups {
  return {
    top: sections.filter((section) => section.placement !== "bottom"),
    bottom: sections.filter((section) => section.placement === "bottom"),
  };
}

/**
 * A section whose surface has no browser implementation. The flag lives on the
 * section itself so a runtime requirement is declared once, next to the rest of
 * the section's data, instead of as a condition callers have to remember.
 */
function isDesktopOnly(section: (typeof SECTIONS)[number]): boolean {
  return "desktopOnly" in section && section.desktopOnly;
}

/**
 * A section that only configures a physical keyboard, so a touch screen has
 * no use for it.
 */
function isKeyboardOnly(section: (typeof SECTIONS)[number]): boolean {
  return "keyboardOnly" in section && section.keyboardOnly;
}

/**
 * Sections visible for the current workspace, each carrying its rendered copy,
 * generated from its source so row labels and descriptions stay searchable.
 * Editor also gets the stored empty-note prompt, which no static text holds.
 */
export function availableSettingsSections(
  aiEnabled: boolean,
  browserRuntime: boolean,
  editorPlaceholder: string,
  coarsePointer = false,
): SettingsSection[] {
  return SECTIONS.filter(
    (section) =>
      (section.id !== "ai" || aiEnabled) &&
      !(browserRuntime && isDesktopOnly(section)) &&
      !(coarsePointer && isKeyboardOnly(section)),
  ).map((section) => ({
    ...section,
    copy: [
      ...SETTINGS_SEARCH_COPY[section.id],
      ...Object.values(settingsCopy[section.id]),
      ...(section.id === "editor" ? [editorPlaceholder] : []),
    ],
  }));
}
