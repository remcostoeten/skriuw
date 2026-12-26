import { agents } from "./agents";
import { ai } from "./ai";
import { auth } from "./auth";
import { calendar } from "./calendar";
import { capture } from "./capture";
import { commands } from "./commands";
import { common } from "./common";
import { database } from "./database";
import { drawing } from "./drawing";
import { editor } from "./editor";
import { graph } from "./graph";
import { history } from "./history";
import { journal } from "./journal";
import { lock } from "./lock";
import { media } from "./media";
import { navigation } from "./navigation";
import { noteChrome } from "./note-chrome";
import { onScreenKeyboard } from "./on-screen-keyboard";
import { onboarding } from "./onboarding";
import { references } from "./references";
import { search } from "./search";
import { settings } from "./settings";
import { settingsAbout } from "./settings-about";
import { settingsAccount } from "./settings-account";
import { settingsAgents } from "./settings-agents";
import { settingsAi } from "./settings-ai";
import { settingsAppearance } from "./settings-appearance";
import { settingsData } from "./settings-data";
import { settingsDictation } from "./settings-dictation";
import { settingsEditor } from "./settings-editor";
import { settingsLock } from "./settings-lock";
import { settingsMedia } from "./settings-media";
import { settingsShortcuts } from "./settings-shortcuts";
import { shared } from "./shared";
import { sharing } from "./sharing";
import { shell } from "./shell";
import { shortcutActions } from "./shortcut-actions";
import { sidebar } from "./sidebar";
import { sync } from "./sync";
import { tasks } from "./tasks";
import { templates } from "./templates";
import { transfer } from "./transfer";
import { trash } from "./trash";
import { workspaceLayout } from "./workspace-layout";
import type { en } from "../en/catalog";
import type { Translation } from "../translate";

export const nl = {
  agents,
  ai,
  auth,
  calendar,
  capture,
  commands,
  common,
  database,
  drawing,
  editor,
  graph,
  history,
  journal,
  lock,
  media,
  navigation,
  noteChrome,
  onScreenKeyboard,
  onboarding,
  references,
  search,
  settings,
  settingsAbout,
  settingsAccount,
  settingsAgents,
  settingsAi,
  settingsAppearance,
  settingsData,
  settingsDictation,
  settingsEditor,
  settingsLock,
  settingsMedia,
  settingsShortcuts,
  shared,
  sharing,
  shell,
  shortcutActions,
  sidebar,
  sync,
  tasks,
  templates,
  transfer,
  trash,
  workspaceLayout,
} satisfies { readonly [TArea in keyof typeof en]: Translation<(typeof en)[TArea]> };
