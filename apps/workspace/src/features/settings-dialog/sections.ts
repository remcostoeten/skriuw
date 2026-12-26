import { areaMessages, t, type Area } from "@/shared/i18n/translate";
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
import { SHORTCUT_DEFINITIONS, shortcutGroupTitle } from "@/commands/definitions";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { SETTINGS_SEARCH_COPY } from "./search-copy.generated";

export type SectionProps = {
  store: RendererStore;
};

export const SECTIONS = [
  {
    id: "appearance",
    get summary() {
      return t("settingsAppearance.chooseHowTheWorkspaceLooksAnd");
    },
    get label() {
      return t("settings.general");
    },
    get description() {
      return t("settings.generalDescription");
    },
    get searchText() {
      return t("settings.generalKeywords");
    },
    icon: SettingsIcon,
  },
  {
    id: "editor",
    get summary() {
      return t("settingsEditor.tuneTheWritingSurfaceWithoutChanging");
    },
    get label() {
      return t("settings.editor");
    },
    get description() {
      return t("settings.editorDescription");
    },
    get searchText() {
      return t("settings.editorKeywords");
    },
    icon: FileTextIcon,
  },
  {
    id: "ai",
    get summary() {
      return t("settingsAi.chooseAModelForWritingTools");
    },
    get label() {
      return t("settings.ai");
    },
    get description() {
      return t("settings.aiDescription");
    },
    get searchText() {
      return t("settings.aiKeywords");
    },
    icon: StarIcon,
    desktopOnly: true,
  },
  {
    id: "dictation",
    get summary() {
      return t("settingsDictation.speakIntoANoteAndChoose");
    },
    get label() {
      return t("settings.dictation");
    },
    get description() {
      return t("settings.dictationDescription");
    },
    get searchText() {
      return t("settings.dictationKeywords");
    },
    icon: MicIcon,
    desktopOnly: true,
  },
  {
    id: "agents",
    get summary() {
      return t("settingsAgents.letCodingAgentsReadAndOrganise");
    },
    get label() {
      return t("settings.agents");
    },
    get description() {
      return t("settings.agentsDescription");
    },
    get searchText() {
      return t("settings.agentsKeywords");
    },
    icon: WaypointsIcon,
    desktopOnly: true,
  },
  {
    id: "shortcuts",
    get summary() {
      return t("settingsShortcuts.clickAShortcutThenPressA");
    },
    get label() {
      return t("settings.shortcuts");
    },
    get description() {
      return t("settings.shortcutsDescription");
    },
    get searchText() {
      return t("settings.shortcutsKeywords", {
        definitions: SHORTCUT_DEFINITIONS.map(
          (definition) =>
            `${definition.label} ${shortcutGroupTitle(definition.group)} ${definition.description ?? ""}`,
        ).join(" "),
      });
    },
    icon: KeyboardIcon,
    keyboardOnly: true,
  },
  {
    id: "media",
    get summary() {
      return t("settings.mediaSummary");
    },
    get label() {
      return t("settings.media");
    },
    get description() {
      return t("settings.mediaDescription");
    },
    get searchText() {
      return t("settings.mediaKeywords");
    },
    icon: ImageIcon,
    desktopOnly: true,
  },
  {
    id: "account",
    get summary() {
      return t("settingsAccount.signInForCloudCapabilitiesYour");
    },
    placement: "bottom",
    get label() {
      return t("settings.account");
    },
    get description() {
      return t("settings.accountDescription");
    },
    get searchText() {
      return t("settings.accountKeywords");
    },
    icon: UserIcon,
  },
  {
    id: "lock",
    get summary() {
      return t("settingsLock.lockSingleNotesOrWholeFolders");
    },
    placement: "bottom",
    get label() {
      return t("settings.privacy");
    },
    get description() {
      return t("settings.privacyDescription");
    },
    get searchText() {
      return t("settings.privacyKeywords");
    },
    icon: LockIcon,
  },
  {
    id: "data",
    get summary() {
      return t("settingsData.importsStoragePortableArchivesBackupsAnd");
    },
    placement: "bottom",
    get label() {
      return t("settings.data");
    },
    get description() {
      return t("settings.dataDescription");
    },
    get searchText() {
      return t("settings.dataKeywords");
    },
    icon: DatabaseIcon,
  },
  {
    id: "about",
    get summary() {
      return t("settingsAbout.versionDetailsUpdatesAndWhereTo");
    },
    placement: "bottom",
    get label() {
      return t("settings.about");
    },
    get description() {
      return t("settings.aboutDescription");
    },
    get searchText() {
      return t("settings.aboutKeywords");
    },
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
  get top() {
    return t("settings.groupWorkspace");
  },
  get bottom() {
    return t("settings.groupAccount");
  },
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

const SECTION_AREAS = {
  appearance: "settingsAppearance",
  editor: "settingsEditor",
  ai: "settingsAi",
  dictation: "settingsDictation",
  agents: "settingsAgents",
  shortcuts: "settingsShortcuts",
  media: "settingsMedia",
  account: "settingsAccount",
  lock: "settingsLock",
  data: "settingsData",
  about: "settingsAbout",
} as const satisfies Record<SectionId, Area>;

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
      ...areaMessages(SECTION_AREAS[section.id]),
      ...(section.id === "editor" ? [editorPlaceholder] : []),
    ],
  }));
}
