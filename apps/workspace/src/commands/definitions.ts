import { t } from "@/shared/i18n/translate";
import { RAIL_ITEMS, railModShiftKeys, railSequenceKeys } from "./rail-items";

/**
 * Direct tab access, in strip order. Generated so the digit keys and the
 * palette commands stay derived from one list instead of ten hand-written
 * copies.
 */
export const TAB_INDEX_ACTION_IDS = [
  "openTab1",
  "openTab2",
  "openTab3",
  "openTab4",
  "openTab5",
  "openTab6",
  "openTab7",
  "openTab8",
  "openTab9",
] as const;

export type TabIndexActionId = (typeof TAB_INDEX_ACTION_IDS)[number];

/** `alt+shift+0` for every note, then one per space in switcher order. */
export const SPACE_INDEX_ACTION_IDS = [
  "openSpace0",
  "openSpace1",
  "openSpace2",
  "openSpace3",
  "openSpace4",
  "openSpace5",
  "openSpace6",
  "openSpace7",
  "openSpace8",
  "openSpace9",
] as const;

export type SpaceIndexActionId = (typeof SPACE_INDEX_ACTION_IDS)[number];

export type ShortcutActionId =
  | SpaceIndexActionId
  | "openSpaceSwitcher"
  | "createSpace"
  | TabIndexActionId
  | "openLastTab"
  | "toggleCommandPalette"
  | "showShortcutHelp"
  | "createNote"
  | "createNoteFromTemplate"
  | "createFolder"
  | "createTag"
  | "createPerson"
  | "togglePinNote"
  | "toggleLockNote"
  | "lockNotesNow"
  | "toggleEditorMode"
  | "toggleVimMode"
  | "toggleFocusMode"
  | "toggleTypewriterScrolling"
  | "toggleOnScreenKeyboard"
  | "renameCurrentNote"
  | "trashCurrentNote"
  | "duplicateCurrentNote"
  | "importMarkdownFile"
  | "closeTab"
  | "reopenClosedTab"
  | "moveTabLeft"
  | "moveTabRight"
  | "nextTab"
  | "previousTab"
  | "openBeside"
  | "openBelow"
  | "closeSplit"
  | "cyclePaneNext"
  | "cyclePanePrevious"
  | "openSettings"
  | "toggleSidebar"
  | "toggleRailLabels"
  | "toggleMetadata"
  | "focusSidebar"
  | "searchNotes"
  | "collapseAllFolders"
  | "focusEditor"
  | "focusMainContent"
  | "focusMetadata"
  | "focusPaneLeft"
  | "focusPaneRight"
  | "previousNote"
  | "nextNote"
  | "goToNotes"
  | "goToJournal"
  | "goToTasks"
  | "goToTags"
  | "goToPeople"
  | "goToTrash"
  | "journalFocusSearch"
  | "journalToday"
  | "journalPreviousDay"
  | "journalNextDay"
  | "journalPreviousWeek"
  | "journalNextWeek"
  | "journalPreviousMonth"
  | "journalNextMonth"
  | "journalPreviousYear"
  | "journalNextYear"
  | "journalGoToDate"
  | "journalNextView"
  | "calendarDayView"
  | "calendarWeekView"
  | "calendarMonthView"
  | "calendarAgendaView"
  | "mediaViewWall"
  | "mediaViewDesk"
  | "mediaViewContext"
  | "mediaAdd"
  | "toggleMaximize"
  | "quitApp"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "insertLink"
  | "openLink"
  | "commentOnSelection"
  | "nextAnnotation"
  | "previousAnnotation"
  | "toggleChecklistItem"
  | "jumpToLine"
  | "toggleDiagramSource"
  | "changeCodeBlockLanguage"
  | "formatCodeBlock"
  | "insertInlineMath"
  | "insertMathBlock"
  | "goToDocumentStart"
  | "goToDocumentEnd"
  | "findInNote"
  | "findAndReplaceInNote"
  | "searchMatchCase"
  | "searchWholeWord"
  | "searchRegex"
  | "toggleAnnotateMode"
  | "repeatAiAction"
  | "dictate"
  | "drawPen"
  | "drawHighlighter"
  | "drawLine"
  | "drawRectangle"
  | "drawEllipse"
  | "drawToggleFill"
  | "drawEraser"
  | "drawSelect"
  | "drawWidthDecrease"
  | "drawWidthIncrease"
  | "drawInkDefault"
  | "drawInkRed"
  | "drawInkOrange"
  | "drawInkYellow"
  | "drawInkGreen"
  | "drawInkTeal"
  | "drawInkBlue"
  | "drawInkViolet";

/**
 * Focus contexts that veto a binding:
 * - `typing` — any text field or contenteditable, including the note editor.
 * - `textField` — native text fields only, so editor-scoped keys still fire
 *   while the caret is in the note.
 * - `sidebarTree` — the tree owns its plain keys (F2/r, Delete, m, shift+enter, alt+arrows)
 *   for the focused row and keeps precedence over same-key global bindings.
 * - `modal` — a dialog or the command palette owns the keyboard.
 */
export type ShortcutGuard = "typing" | "textField" | "sidebarTree" | "modal";

/** Runtime platforms, matching `detectPlatform()` from the shortcut package. */
export type ShortcutPlatform = "mac" | "windows" | "linux";

export type ShortcutDefinition = {
  id: ShortcutActionId;
  keys: string | string[];
  label: string;
  group: string;
  /**
   * Longer note for discovery UI, e.g. when the binding deliberately overrides
   * a native key. Falls back to `label`.
   */
  description?: string;
  /** Extra focus contexts where the binding must stay silent. */
  guards?: readonly ShortcutGuard[];
  /**
   * Platforms where the default combo is registered. Omitted means every
   * platform. Lets a default stay off a platform that already owns the combo,
   * while a user override still binds everywhere.
   */
  platforms?: readonly ShortcutPlatform[];
  /**
   * Named scopes the binding requires to fire. Bindings with scopes run only
   * when the workspace has at least one matching scope active, letting a key
   * like `mod+n` mean different things per route.
   */
  scopes?: string | string[];
  /**
   * Scopes that must *all* be active, where `scopes` needs only one. For a
   * binding whose command is gated on two independent conditions at once, like
   * find-in-note wanting both the notes route and a focused editor.
   */
  allScopes?: readonly string[];
  /**
   * Modifier combos that should keep working while the caret is in the
   * ProseMirror editor or an input. Plain-key shortcuts must leave this off so
   * they never steal typed characters.
   */
  worksWhileTyping?: boolean;
  secondaryKeys?: string;
  /**
   * Whether `secondaryKeys` also survives typing. Off by default: alternates
   * are usually plain keys that must never steal a typed character.
   */
  secondaryWorksWhileTyping?: boolean;
  boundInEditor?: boolean;
  /**
   * An action this binding deliberately shares a combo with. Legal only when
   * the two are arbitrated per keypress rather than by scopes or guards: the
   * editor-bound holder claims the event when it can act on it and otherwise
   * leaves it alone to reach the window binding, or the holder's surface never
   * mounts on the route that scopes the window binding. The overlap tests exempt the
   * declared pair, so nothing else can share a combo by accident.
   */
  sharesComboWith?: ShortcutActionId;
};

/**
 * `alt+1`…`alt+9` plus `alt+0` for the last tab, VS Code style. Nothing fires
 * unless the `tabs` scope is active, so with the tabbed workspace off the
 * keypress falls through untouched.
 */
const TAB_INDEX_DEFINITIONS: readonly ShortcutDefinition[] = [
  ...TAB_INDEX_ACTION_IDS.map((id, index) => ({
    id,
    keys: `alt+${index + 1}`,
    get label() {
      return t("shortcutActions.goToTab", { position: index + 1 });
    },
    get description() {
      return t("shortcutActions.tabIndexDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"] as const,
    scopes: "tabs",
  })),
  {
    id: "openLastTab",
    keys: "alt+0",
    get label() {
      return t("shortcutActions.openLastTab");
    },
    get description() {
      return t("shortcutActions.tabIndexDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"] as const,
    scopes: "tabs",
  },
];

const SPACE_INDEX_DEFINITIONS: readonly ShortcutDefinition[] = SPACE_INDEX_ACTION_IDS.map(
  (id, index) => ({
    id,
    keys: `alt+shift+${index}`,
    get label() {
      return index === 0
        ? t("shortcutActions.showAllNotes")
        : t("shortcutActions.goToSpace", { position: index });
    },
    get description() {
      return index === 0
        ? t("shortcutActions.showAllNotesDescription")
        : t("shortcutActions.goToSpaceDescription");
    },
    group: "Spaces",
    worksWhileTyping: true,
    guards: ["modal"] as const,
    scopes: "notes-route",
  }),
);

/**
 * `mod+shift+<n>`, one per rail item, numbered in visual order. Trash keeps
 * its existing `g then t then 5` alternate; primary rail destinations do not
 * use sequence shortcuts. Every binding stays silent behind a modal so the
 * command palette and settings keep ownership of the keyboard.
 */
const RAIL_NAVIGATION_DEFINITIONS: readonly ShortcutDefinition[] = RAIL_ITEMS.map((item, index) => {
  const position = index + 1;
  return {
    id: item.actionId,
    keys: railModShiftKeys(position),
    secondaryKeys: item.section === "utility" ? railSequenceKeys(position) : undefined,
    get label() {
      return t("shortcutActions.goToDestination", { destination: item.label.toLowerCase() });
    },
    get description() {
      const destination = item.label.toLowerCase();
      return item.section === "utility"
        ? t("shortcutActions.goToDestinationSequenceDescription", { destination, position })
        : t("shortcutActions.goToDestinationDescription", { destination });
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
  };
});

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  {
    id: "toggleCommandPalette",
    keys: "mod+k",
    secondaryKeys: "mod+shift+p",
    secondaryWorksWhileTyping: true,
    get label() {
      return t("shortcutActions.toggleCommandPalette");
    },
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "showShortcutHelp",
    keys: "mod+slash",
    get label() {
      return t("shortcutActions.showShortcutHelp");
    },
    get description() {
      return t("shortcutActions.showShortcutHelpDescription");
    },
    group: "General",
    worksWhileTyping: true,
    guards: ["modal"],
  },
  {
    id: "createNote",
    keys: "mod+n",
    get label() {
      return t("shortcutActions.createNote");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "createNoteFromTemplate",
    keys: "mod+alt+n",
    get label() {
      return t("shortcutActions.createNoteFromTemplate");
    },
    get description() {
      return t("shortcutActions.createNoteFromTemplateDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "note-create",
  },
  {
    id: "createFolder",
    keys: "mod+shift+n",
    get label() {
      return t("shortcutActions.createFolder");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "createTag",
    keys: "mod+shift+t",
    get label() {
      return t("shortcutActions.createTag");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "tags-route",
  },
  {
    id: "createPerson",
    keys: "mod+shift+u",
    get label() {
      return t("shortcutActions.createPerson");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "togglePinNote",
    keys: "mod+p",
    get label() {
      return t("shortcutActions.togglePinNote");
    },
    get description() {
      return t("shortcutActions.togglePinNoteDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleLockNote",
    keys: "mod+shift+l",
    get label() {
      return t("shortcutActions.toggleLockNote");
    },
    get description() {
      return t("shortcutActions.toggleLockNoteDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "lockNotesNow",
    keys: "mod+alt+l",
    get label() {
      return t("shortcutActions.lockNotesNow");
    },
    get description() {
      return t("shortcutActions.lockNotesNowDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "renameCurrentNote",
    keys: "f2",
    get label() {
      return t("shortcutActions.renameCurrentNote");
    },
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["textField", "sidebarTree", "modal"],
    scopes: "notes-route",
  },
  {
    id: "trashCurrentNote",
    keys: "mod+backspace",
    secondaryKeys: "mod+delete",
    get label() {
      return t("shortcutActions.trashCurrentNote");
    },
    get description() {
      return t("shortcutActions.trashCurrentNoteDescription");
    },
    group: "Workspace",
    guards: ["sidebarTree", "modal"],
    scopes: "notes-route",
  },
  {
    id: "duplicateCurrentNote",
    keys: "mod+shift+d",
    get label() {
      return t("shortcutActions.duplicateCurrentNote");
    },
    get description() {
      return t("shortcutActions.duplicateCurrentNoteDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["textField", "modal"],
    scopes: "notes-route",
  },
  {
    id: "importMarkdownFile",
    keys: "ctrl+shift+o",
    get label() {
      return t("shortcutActions.importMarkdownFile");
    },
    get description() {
      return t("shortcutActions.importMarkdownFileDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["modal"],
  },
  {
    id: "toggleAnnotateMode",
    keys: "mod+shift+a",
    get label() {
      return t("shortcutActions.toggleAnnotateMode");
    },
    get description() {
      return t("shortcutActions.toggleAnnotateModeDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "repeatAiAction",
    keys: "mod+shift+r",
    get label() {
      return t("shortcutActions.repeatAiAction");
    },
    get description() {
      return t("shortcutActions.repeatAiActionDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "dictate",
    keys: "mod+shift+space",
    get label() {
      return t("shortcutActions.dictate");
    },
    get description() {
      return t("shortcutActions.dictateDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "toggleEditorMode",
    keys: "mod+m",
    get label() {
      return t("shortcutActions.toggleEditorMode");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleVimMode",
    keys: "mod+alt+i",
    get label() {
      return t("shortcutActions.toggleVimMode");
    },
    get description() {
      return t("shortcutActions.toggleVimModeDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleFocusMode",
    keys: "mod+shift+f",
    get label() {
      return t("shortcutActions.toggleFocusMode");
    },
    get description() {
      return t("shortcutActions.toggleFocusModeDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "toggleOnScreenKeyboard",
    keys: "mod+alt+k",
    get label() {
      return t("shortcutActions.toggleOnScreenKeyboard");
    },
    get description() {
      return t("shortcutActions.toggleOnScreenKeyboardDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleTypewriterScrolling",
    keys: "mod+shift+y",
    get label() {
      return t("shortcutActions.toggleTypewriterScrolling");
    },
    get description() {
      return t("shortcutActions.toggleTypewriterScrollingDescription");
    },
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "closeTab",
    keys: "mod+w",
    get label() {
      return t("shortcutActions.closeTab");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "reopenClosedTab",
    keys: "mod+shift+w",
    get label() {
      return t("shortcutActions.reopenClosedTab");
    },
    get description() {
      return t("shortcutActions.reopenClosedTabDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "moveTabLeft",
    keys: "ctrl+shift+pageup",
    get label() {
      return t("shortcutActions.moveTabLeft");
    },
    get description() {
      return t("shortcutActions.moveTabLeftDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "moveTabRight",
    keys: "ctrl+shift+pagedown",
    get label() {
      return t("shortcutActions.moveTabRight");
    },
    get description() {
      return t("shortcutActions.moveTabRightDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "nextTab",
    keys: "ctrl+tab",
    get label() {
      return t("shortcutActions.nextTab");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "previousTab",
    keys: "ctrl+shift+tab",
    get label() {
      return t("shortcutActions.previousTab");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  ...TAB_INDEX_DEFINITIONS,
  {
    id: "openBeside",
    keys: "mod+alt+v",
    get label() {
      return t("shortcutActions.openBeside");
    },
    get description() {
      return t("shortcutActions.openBesideDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "openBelow",
    keys: "mod+alt+h",
    get label() {
      return t("shortcutActions.openBelow");
    },
    get description() {
      return t("shortcutActions.openBelowDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "closeSplit",
    keys: "mod+alt+w",
    get label() {
      return t("shortcutActions.closeSplit");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "cyclePaneNext",
    keys: "mod+alt+tab",
    get label() {
      return t("shortcutActions.cyclePaneNext");
    },
    get description() {
      return t("shortcutActions.cyclePaneNextDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "split",
  },
  {
    id: "cyclePanePrevious",
    keys: "mod+alt+shift+tab",
    get label() {
      return t("shortcutActions.cyclePanePrevious");
    },
    get description() {
      return t("shortcutActions.cyclePanePreviousDescription");
    },
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "split",
  },
  {
    id: "openSettings",
    keys: "mod+,",
    get label() {
      return t("shortcutActions.openSettings");
    },
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "toggleSidebar",
    keys: "mod+b",
    get label() {
      return t("shortcutActions.toggleSidebar");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "sidebar-route",
  },
  {
    id: "toggleRailLabels",
    keys: "mod+alt+b",
    get label() {
      return t("shortcutActions.toggleRailLabels");
    },
    get description() {
      return t("shortcutActions.toggleRailLabelsDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
  },
  {
    id: "toggleMetadata",
    keys: "ctrl+shift+b",
    get label() {
      return t("shortcutActions.toggleMetadata");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "focusSidebar",
    keys: "mod+e",
    get label() {
      return t("shortcutActions.focusSidebar");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "searchNotes",
    keys: "mod+shift+s",
    get label() {
      return t("shortcutActions.searchNotes");
    },
    get description() {
      return t("shortcutActions.searchNotesDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "openSpaceSwitcher",
    keys: "alt+shift+o",
    get label() {
      return t("shortcutActions.openSpaceSwitcher");
    },
    get description() {
      return t("shortcutActions.openSpaceSwitcherDescription");
    },
    group: "Spaces",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "createSpace",
    keys: "alt+shift+s",
    get label() {
      return t("shortcutActions.createSpace");
    },
    get description() {
      return t("shortcutActions.createSpaceDescription");
    },
    group: "Spaces",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  ...SPACE_INDEX_DEFINITIONS,
  {
    id: "collapseAllFolders",
    keys: "mod+shift+e",
    get label() {
      return t("shortcutActions.collapseAllFolders");
    },
    get description() {
      return t("shortcutActions.collapseAllFoldersDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "focusEditor",
    keys: "mod+2",
    secondaryKeys: "slash",
    get label() {
      return t("shortcutActions.focusEditor");
    },
    get description() {
      return t("shortcutActions.focusEditorDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "focusMainContent",
    keys: "g then m",
    get label() {
      return t("shortcutActions.focusMainContent");
    },
    get description() {
      return t("shortcutActions.focusMainContentDescription");
    },
    group: "Navigation",
    guards: ["modal"],
  },
  {
    id: "focusPaneLeft",
    keys: "mod+alt+arrowleft",
    get label() {
      return t("shortcutActions.focusPaneLeft");
    },
    get description() {
      return t("shortcutActions.focusPaneLeftDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "split",
  },
  {
    id: "focusPaneRight",
    keys: "mod+alt+arrowright",
    get label() {
      return t("shortcutActions.focusPaneRight");
    },
    get description() {
      return t("shortcutActions.focusPaneRightDescription");
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "split",
  },
  {
    id: "focusMetadata",
    keys: "mod+3",
    get label() {
      return t("shortcutActions.focusMetadata");
    },
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "previousNote",
    keys: "ctrl+shift+bracketleft",
    get label() {
      return t("shortcutActions.previousNote");
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "nextNote",
    keys: "ctrl+shift+bracketright",
    get label() {
      return t("shortcutActions.nextNote");
    },
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  ...RAIL_NAVIGATION_DEFINITIONS,
  {
    id: "journalFocusSearch",
    keys: "slash",
    get label() {
      return t("shortcutActions.journalFocusSearch");
    },
    get description() {
      return t("shortcutActions.journalFocusSearchDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalToday",
    keys: "t",
    get label() {
      return t("shortcutActions.journalToday");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousDay",
    keys: "bracketleft",
    get label() {
      return t("shortcutActions.journalPreviousDay");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextDay",
    keys: "bracketright",
    get label() {
      return t("shortcutActions.journalNextDay");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousWeek",
    keys: "shift+bracketleft",
    get label() {
      return t("shortcutActions.journalPreviousWeek");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextWeek",
    keys: "shift+bracketright",
    get label() {
      return t("shortcutActions.journalNextWeek");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousMonth",
    keys: "alt+bracketleft",
    get label() {
      return t("shortcutActions.journalPreviousMonth");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextMonth",
    keys: "alt+bracketright",
    get label() {
      return t("shortcutActions.journalNextMonth");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousYear",
    keys: "alt+shift+bracketleft",
    get label() {
      return t("shortcutActions.journalPreviousYear");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextYear",
    keys: "alt+shift+bracketright",
    get label() {
      return t("shortcutActions.journalNextYear");
    },
    get description() {
      return t("shortcutActions.journalBracketDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalGoToDate",
    keys: "shift+d",
    get label() {
      return t("shortcutActions.journalGoToDate");
    },
    get description() {
      return t("shortcutActions.journalGoToDateDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextView",
    keys: "shift+w",
    get label() {
      return t("shortcutActions.journalNextView");
    },
    get description() {
      return t("shortcutActions.journalNextViewDescription");
    },
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "calendarDayView",
    keys: "d",
    get label() {
      return t("shortcutActions.calendarDayView");
    },
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarWeekView",
    keys: "w",
    get label() {
      return t("shortcutActions.calendarWeekView");
    },
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarMonthView",
    keys: "m",
    get label() {
      return t("shortcutActions.calendarMonthView");
    },
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarAgendaView",
    keys: "s",
    get label() {
      return t("shortcutActions.calendarAgendaView");
    },
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "mediaViewWall",
    keys: "1",
    get label() {
      return t("shortcutActions.mediaViewWall");
    },
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaViewDesk",
    keys: "2",
    get label() {
      return t("shortcutActions.mediaViewDesk");
    },
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaViewContext",
    keys: "3",
    get label() {
      return t("shortcutActions.mediaViewContext");
    },
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaAdd",
    keys: "a",
    get label() {
      return t("shortcutActions.mediaAdd");
    },
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "toggleMaximize",
    keys: "mod+enter",
    get label() {
      return t("shortcutActions.toggleMaximize");
    },
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "quitApp",
    keys: "mod+shift+q",
    get label() {
      return t("shortcutActions.quitApp");
    },
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "zoomIn",
    keys: "mod+equal",
    get label() {
      return t("shortcutActions.zoomIn");
    },
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "zoomOut",
    keys: "mod+minus",
    get label() {
      return t("shortcutActions.zoomOut");
    },
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "zoomReset",
    keys: "mod+0",
    get label() {
      return t("shortcutActions.zoomReset");
    },
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "insertLink",
    keys: "mod+k",
    secondaryKeys: "mod+shift+k",
    secondaryWorksWhileTyping: true,
    get label() {
      return t("shortcutActions.insertLink");
    },
    get description() {
      return t("shortcutActions.insertLinkDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
    sharesComboWith: "toggleCommandPalette",
  },
  {
    id: "openLink",
    keys: "mod+shift+enter",
    get label() {
      return t("shortcutActions.openLink");
    },
    get description() {
      return t("shortcutActions.openLinkDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "commentOnSelection",
    keys: "mod+shift+m",
    get label() {
      return t("shortcutActions.commentOnSelection");
    },
    get description() {
      return t("shortcutActions.commentOnSelectionDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "nextAnnotation",
    keys: "mod+alt+arrowdown",
    get label() {
      return t("shortcutActions.nextAnnotation");
    },
    get description() {
      return t("shortcutActions.nextAnnotationDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "previousAnnotation",
    keys: "mod+alt+arrowup",
    get label() {
      return t("shortcutActions.previousAnnotation");
    },
    get description() {
      return t("shortcutActions.previousAnnotationDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "toggleChecklistItem",
    keys: "alt+shift+enter",
    get label() {
      return t("shortcutActions.toggleChecklistItem");
    },
    get description() {
      return t("shortcutActions.toggleChecklistItemDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "jumpToLine",
    keys: "mod+g",
    get label() {
      return t("shortcutActions.jumpToLine");
    },
    get description() {
      return t("shortcutActions.jumpToLineDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "toggleDiagramSource",
    keys: "mod+alt+p",
    get label() {
      return t("shortcutActions.toggleDiagramSource");
    },
    get description() {
      return t("shortcutActions.toggleDiagramSourceDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "changeCodeBlockLanguage",
    keys: "mod+alt+c",
    get label() {
      return t("shortcutActions.changeCodeBlockLanguage");
    },
    get description() {
      return t("shortcutActions.changeCodeBlockLanguageDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "formatCodeBlock",
    keys: "shift+tab",
    get label() {
      return t("shortcutActions.formatCodeBlock");
    },
    get description() {
      return t("shortcutActions.formatCodeBlockDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "insertInlineMath",
    keys: "mod+alt+e",
    get label() {
      return t("shortcutActions.insertInlineMath");
    },
    get description() {
      return t("shortcutActions.insertInlineMathDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "insertMathBlock",
    keys: "mod+alt+shift+e",
    get label() {
      return t("shortcutActions.insertMathBlock");
    },
    get description() {
      return t("shortcutActions.insertMathBlockDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "goToDocumentStart",
    keys: "ctrl+arrowup",
    get label() {
      return t("shortcutActions.goToDocumentStart");
    },
    get description() {
      return t("shortcutActions.goToDocumentStartDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    platforms: ["windows", "linux"],
    boundInEditor: true,
  },
  {
    id: "goToDocumentEnd",
    keys: "ctrl+arrowdown",
    get label() {
      return t("shortcutActions.goToDocumentEnd");
    },
    get description() {
      return t("shortcutActions.goToDocumentEndDescription");
    },
    group: "Editor",
    worksWhileTyping: true,
    platforms: ["windows", "linux"],
    boundInEditor: true,
  },
  {
    id: "findInNote",
    keys: "mod+f",
    get label() {
      return t("shortcutActions.findInNote");
    },
    get description() {
      return t("shortcutActions.findInNoteDescription");
    },
    group: "Editor search",
    worksWhileTyping: true,
    allScopes: ["notes-route", "note-focus"],
  },
  {
    id: "findAndReplaceInNote",
    keys: "mod+h",
    secondaryKeys: "mod+alt+f",
    secondaryWorksWhileTyping: true,
    get label() {
      return t("shortcutActions.findAndReplaceInNote");
    },
    get description() {
      return t("shortcutActions.findAndReplaceInNoteDescription");
    },
    group: "Editor search",
    worksWhileTyping: true,
    allScopes: ["notes-route", "note-focus"],
  },
  {
    id: "searchMatchCase",
    keys: "alt+c",
    get label() {
      return t("shortcutActions.searchMatchCase");
    },
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "searchWholeWord",
    keys: "alt+w",
    get label() {
      return t("shortcutActions.searchWholeWord");
    },
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "searchRegex",
    keys: "alt+r",
    get label() {
      return t("shortcutActions.searchRegex");
    },
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "drawPen",
    keys: "p",
    get label() {
      return t("shortcutActions.drawPen");
    },
    get description() {
      return t("shortcutActions.drawPenDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawHighlighter",
    keys: "h",
    get label() {
      return t("shortcutActions.drawHighlighter");
    },
    get description() {
      return t("shortcutActions.drawHighlighterDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawLine",
    keys: "l",
    get label() {
      return t("shortcutActions.drawLine");
    },
    get description() {
      return t("shortcutActions.drawLineDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawRectangle",
    keys: "r",
    get label() {
      return t("shortcutActions.drawRectangle");
    },
    get description() {
      return t("shortcutActions.drawRectangleDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawEllipse",
    keys: "o",
    get label() {
      return t("shortcutActions.drawEllipse");
    },
    get description() {
      return t("shortcutActions.drawEllipseDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawToggleFill",
    keys: "f",
    get label() {
      return t("shortcutActions.drawToggleFill");
    },
    get description() {
      return t("shortcutActions.drawToggleFillDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawEraser",
    keys: "e",
    get label() {
      return t("shortcutActions.drawEraser");
    },
    get description() {
      return t("shortcutActions.drawEraserDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawSelect",
    keys: "v",
    get label() {
      return t("shortcutActions.drawSelect");
    },
    get description() {
      return t("shortcutActions.drawSelectDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawWidthDecrease",
    keys: "minus",
    get label() {
      return t("shortcutActions.drawWidthDecrease");
    },
    get description() {
      return t("shortcutActions.drawWidthDecreaseDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawWidthIncrease",
    keys: "equal",
    get label() {
      return t("shortcutActions.drawWidthIncrease");
    },
    get description() {
      return t("shortcutActions.drawWidthIncreaseDescription");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkDefault",
    keys: "1",
    get label() {
      return t("shortcutActions.drawInkDefault");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewWall",
  },
  {
    id: "drawInkRed",
    keys: "2",
    get label() {
      return t("shortcutActions.drawInkRed");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewDesk",
  },
  {
    id: "drawInkOrange",
    keys: "3",
    get label() {
      return t("shortcutActions.drawInkOrange");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewContext",
  },
  {
    id: "drawInkYellow",
    keys: "4",
    get label() {
      return t("shortcutActions.drawInkYellow");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkGreen",
    keys: "5",
    get label() {
      return t("shortcutActions.drawInkGreen");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkTeal",
    keys: "6",
    get label() {
      return t("shortcutActions.drawInkTeal");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkBlue",
    keys: "7",
    get label() {
      return t("shortcutActions.drawInkBlue");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkViolet",
    keys: "8",
    get label() {
      return t("shortcutActions.drawInkViolet");
    },
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
];

type GroupTitleKey =
  | "shortcutActions.groupGeneral"
  | "shortcutActions.groupWorkspace"
  | "shortcutActions.groupTabs"
  | "shortcutActions.groupNavigation"
  | "shortcutActions.groupJournal"
  | "shortcutActions.groupCalendar"
  | "shortcutActions.groupMedia"
  | "shortcutActions.groupEditor"
  | "shortcutActions.groupEditorSearch"
  | "shortcutActions.groupDrawing"
  | "shortcutActions.groupSpaces"
  | "shortcutActions.groupView";

const GROUP_TITLES: ReadonlyMap<string, GroupTitleKey> = new Map([
  ["General", "shortcutActions.groupGeneral"],
  ["Workspace", "shortcutActions.groupWorkspace"],
  ["Tabs", "shortcutActions.groupTabs"],
  ["Navigation", "shortcutActions.groupNavigation"],
  ["Journal", "shortcutActions.groupJournal"],
  ["Calendar", "shortcutActions.groupCalendar"],
  ["Media", "shortcutActions.groupMedia"],
  ["Editor", "shortcutActions.groupEditor"],
  ["Editor search", "shortcutActions.groupEditorSearch"],
  ["Drawing", "shortcutActions.groupDrawing"],
  ["Spaces", "shortcutActions.groupSpaces"],
  ["View", "shortcutActions.groupView"],
]);

/**
 * @name shortcutGroupTitle
 * @description The shown name of a shortcut group. `group` itself stays English,
 * because ids and filters are built from it.
 *
 * @example
 * shortcutGroupTitle("Drawing"); // "Tekenen" in Dutch
 */
export function shortcutGroupTitle(group: string): string {
  const key = GROUP_TITLES.get(group);
  return key ? t(key) : group;
}
