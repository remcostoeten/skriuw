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

const JOURNAL_BRACKET_DESCRIPTION =
  "The bracket keys move through the journal: a bracket alone moves one day, shift one week, alt one month, and alt+shift one year. Months and years keep the day of the month, or use the last day of a shorter month. Every key is on the main block of a 60% keyboard. None fires while the caret is in the entry.";

const TAB_INDEX_DESCRIPTION =
  "Activate the tab at this position in the focused pane. Alt avoids the mod+digit focus and zoom bindings. Browsers reserve ctrl+digits for their own tabs, so this works on desktop and may not work on the web.";

/**
 * `alt+1`…`alt+9` plus `alt+0` for the last tab, VS Code style. Nothing fires
 * unless the `tabs` scope is active, so with the tabbed workspace off the
 * keypress falls through untouched.
 */
const TAB_INDEX_DEFINITIONS: readonly ShortcutDefinition[] = [
  ...TAB_INDEX_ACTION_IDS.map((id, index) => ({
    id,
    keys: `alt+${index + 1}`,
    label: `Go to tab ${index + 1}`,
    description: TAB_INDEX_DESCRIPTION,
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"] as const,
    scopes: "tabs",
  })),
  {
    id: "openLastTab",
    keys: "alt+0",
    label: "Go to last tab",
    description: TAB_INDEX_DESCRIPTION,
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
    label: index === 0 ? "Show all notes" : `Go to space ${index}`,
    description:
      index === 0
        ? "Show every note in the sidebar instead of one space."
        : "Show the space at this position of the switcher in the sidebar.",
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
  const destination = item.label.toLowerCase();
  return {
    id: item.actionId,
    keys: railModShiftKeys(position),
    secondaryKeys: item.section === "utility" ? railSequenceKeys(position) : undefined,
    label: `Go to ${destination}`,
    description:
      item.section === "utility"
        ? `Go to ${destination}. Also fires as g then t then ${position}.`
        : `Go to ${destination}.`,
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
    label: "Open command palette",
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "showShortcutHelp",
    keys: "mod+slash",
    label: "Show keyboard shortcuts",
    description:
      "Open the cheat sheet that lists every shortcut by area, with the keys currently bound. It also works from inside a note. Escape or a second press closes it.",
    group: "General",
    worksWhileTyping: true,
    guards: ["modal"],
  },
  {
    id: "createNote",
    keys: "mod+n",
    label: "New note",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "createNoteFromTemplate",
    keys: "mod+alt+n",
    label: "New note from template",
    description:
      "Open the template picker and create a note from the chosen template. mod+n creates a blank note.",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "note-create",
  },
  {
    id: "createFolder",
    keys: "mod+shift+n",
    label: "New folder",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "createTag",
    keys: "mod+shift+t",
    label: "New tag",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "tags-route",
  },
  {
    id: "createPerson",
    keys: "mod+shift+u",
    label: "New person",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "togglePinNote",
    keys: "mod+p",
    label: "Pin or unpin current note",
    description:
      "Pin or unpin the current note. While the sidebar tree has focus it targets the focused row instead of the note the editor shows.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleLockNote",
    keys: "mod+shift+l",
    label: "Lock or unlock current note",
    description:
      "Lock the current note behind your PIN, or unlock it permanently. While the sidebar tree has focus it targets the focused row instead of the note the editor shows.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "lockNotesNow",
    keys: "mod+alt+l",
    label: "Lock notes now",
    description: "Discard the lock key for this session and close every locked note.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "renameCurrentNote",
    keys: "f2",
    label: "Rename current note",
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["textField", "sidebarTree", "modal"],
    scopes: "notes-route",
  },
  {
    id: "trashCurrentNote",
    keys: "mod+backspace",
    secondaryKeys: "mod+delete",
    label: "Move current note to trash",
    description:
      "Move the current note to trash. Does nothing while the caret is in a note or text field, so mod+backspace still deletes a word there.",
    group: "Workspace",
    guards: ["sidebarTree", "modal"],
    scopes: "notes-route",
  },
  {
    id: "duplicateCurrentNote",
    keys: "mod+shift+d",
    label: "Duplicate current note",
    description:
      "Duplicate the sidebar's focused note, or the open one, and rename the copy. Overrides the browser's bookmark-all-tabs default on web.",
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["textField", "modal"],
    scopes: "notes-route",
  },
  {
    id: "importMarkdownFile",
    keys: "ctrl+shift+o",
    label: "Import markdown file",
    description:
      "Import a single .md, .markdown, or .txt file as a new note, through the same pipeline as Import notes from folder. Flushes pending edits first and ignores a second press while an import is already running.",
    group: "Workspace",
    worksWhileTyping: true,
    guards: ["modal"],
  },
  {
    id: "toggleAnnotateMode",
    keys: "mod+shift+a",
    label: "Annotate note",
    description:
      "Draw over the whole note. Escape leaves annotate mode and returns focus to the text.",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "repeatAiAction",
    keys: "mod+shift+r",
    label: "AI: Repeat last action",
    description:
      "Run the last AI action again with the same instruction: selection actions against the current selection, note actions against the current note. Disabled until an action has run this session, and while AI is off.",
    group: "Editor",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "dictate",
    keys: "mod+shift+space",
    label: "Dictate",
    description:
      "Start dictating at the caret. Space pauses, Enter inserts the text, 1 to 5 pick a style, and Escape cancels.",
    group: "Editor",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "toggleEditorMode",
    keys: "mod+m",
    label: "Toggle raw Markdown mode",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleVimMode",
    keys: "mod+alt+i",
    label: "Toggle Vim mode",
    description:
      "Modal Vim editing in the rendered editor and in raw Markdown mode. Escape returns to normal mode. i, a, o and similar keys enter insert mode.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleFocusMode",
    keys: "mod+shift+f",
    label: "Toggle focus mode",
    description:
      "Hide the rail, sidebar, inspector, tab strip, and toolbar so only the note remains. The same keys or Escape restore the workspace. With Vim on, Escape goes to Vim.",
    group: "Workspace",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "toggleOnScreenKeyboard",
    keys: "mod+alt+k",
    label: "Toggle on-screen keyboard",
    description:
      "Show or hide the on-screen keyboard dock under the workspace. It types into the editor you last focused. Not available on the phone-width layout; some Linux desktops claim mod+alt+k, so rebind if the OS wins.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "toggleTypewriterScrolling",
    keys: "mod+shift+y",
    label: "Toggle typewriter scrolling",
    description:
      "Keep the caret line vertically centred while typing, in the rendered editor and in raw Markdown mode.",
    group: "Workspace",
    worksWhileTyping: true,
  },
  {
    id: "closeTab",
    keys: "mod+w",
    label: "Close tab",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "reopenClosedTab",
    keys: "mod+shift+w",
    label: "Reopen closed tab",
    description:
      "Reopen the last tab closed in this pane at its old position, up to the ten most recent. It undoes Close tab. Browsers use ctrl+shift+t for this, but here that key is New tag.",
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "moveTabLeft",
    keys: "ctrl+shift+pageup",
    label: "Move tab left",
    description:
      "Move the active tab one position left, wrapping at the ends. Browsers reserve this combo for their own tabs, so it works on desktop and may not work on the web.",
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "moveTabRight",
    keys: "ctrl+shift+pagedown",
    label: "Move tab right",
    description:
      "Move the active tab one position right, wrapping at the ends. Browsers reserve this combo for their own tabs, so it works on desktop and may not work on the web.",
    group: "Tabs",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "tabs",
  },
  {
    id: "nextTab",
    keys: "ctrl+tab",
    label: "Next tab",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "previousTab",
    keys: "ctrl+shift+tab",
    label: "Previous tab",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  ...TAB_INDEX_DEFINITIONS,
  {
    id: "openBeside",
    keys: "mod+alt+v",
    label: "Split vertically",
    description:
      "Open the current note in a second pane beside this one. With a split already open, it only arranges the panes side by side and keeps what each one shows.",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "openBelow",
    keys: "mod+alt+h",
    label: "Split horizontally",
    description:
      "Open the current note in a second pane below this one. With a split already open, it only stacks the panes and keeps what each one shows.",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "closeSplit",
    keys: "mod+alt+w",
    label: "Close split view",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "cyclePaneNext",
    keys: "mod+alt+tab",
    label: "Cycle to next pane",
    description:
      "Move keyboard focus to the next pane, wrapping at the end. Some Linux desktops claim ctrl+alt+tab for their own window switching, so rebind if the OS wins.",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "split",
  },
  {
    id: "cyclePanePrevious",
    keys: "mod+alt+shift+tab",
    label: "Cycle to previous pane",
    description:
      "Move keyboard focus to the previous pane, wrapping at the start. Some Linux desktops claim ctrl+alt+tab for their own window switching, so rebind if the OS wins.",
    group: "Tabs",
    worksWhileTyping: true,
    scopes: "split",
  },
  {
    id: "openSettings",
    keys: "mod+,",
    label: "Open settings",
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "toggleSidebar",
    keys: "mod+b",
    label: "Toggle sidebar",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "sidebar-route",
  },
  {
    id: "toggleRailLabels",
    keys: "mod+alt+b",
    label: "Toggle rail labels",
    description:
      "Widen the navigation rail to show each destination's name and shortcut, or narrow it back to icons.",
    group: "Navigation",
    worksWhileTyping: true,
  },
  {
    id: "toggleMetadata",
    keys: "ctrl+shift+b",
    label: "Toggle metadata panel",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "focusSidebar",
    keys: "mod+e",
    label: "Focus sidebar",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "searchNotes",
    keys: "mod+shift+s",
    label: "Search notes",
    description:
      "Open the search field in the notes sidebar and put the caret in it. The sidebar opens first when it is hidden.",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "openSpaceSwitcher",
    keys: "alt+shift+o",
    label: "Switch space",
    description: "Open the space switcher at the top of the notes sidebar.",
    group: "Spaces",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "createSpace",
    keys: "alt+shift+s",
    label: "New space",
    description: "Name a new space in the notes sidebar, or pick the folder that becomes one.",
    group: "Spaces",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  ...SPACE_INDEX_DEFINITIONS,
  {
    id: "collapseAllFolders",
    keys: "mod+shift+e",
    label: "Collapse all folders",
    description:
      "Collapse every folder in the sidebar tree. This is the shifted version of mod+e, which focuses the sidebar.",
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "focusEditor",
    keys: "mod+2",
    secondaryKeys: "slash",
    label: "Focus editor",
    description:
      "Focus the editor content. With a split open, it returns to the pane that had focus last. It works on notes only, so the plain-key alternate stays off the journal, where / opens the entry search.",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "focusMainContent",
    keys: "g then m",
    label: "Focus main content",
    description:
      "Move keyboard focus into the main content area of the current view: the open note's editor on the notes route, the view itself everywhere else. Plain keys, so it never fires while typing.",
    group: "Navigation",
    guards: ["modal"],
  },
  {
    id: "focusPaneLeft",
    keys: "mod+alt+arrowleft",
    label: "Focus pane to the left",
    description:
      "Move keyboard focus to the split pane on the left. Three modifiers keep it clear of native word and line motion. Some Linux desktops and macOS apps claim mod+alt+arrows, so rebind it if the OS wins.",
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "split",
  },
  {
    id: "focusPaneRight",
    keys: "mod+alt+arrowright",
    label: "Focus pane to the right",
    description:
      "Move keyboard focus to the split pane on the right. Three modifiers keep it clear of native word and line motion. Some Linux desktops and macOS apps claim mod+alt+arrows, so rebind it if the OS wins.",
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "split",
  },
  {
    id: "focusMetadata",
    keys: "mod+3",
    label: "Focus metadata panel",
    group: "Navigation",
    worksWhileTyping: true,
    scopes: "notes-route",
  },
  {
    id: "previousNote",
    keys: "ctrl+shift+bracketleft",
    label: "Previous note",
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  {
    id: "nextNote",
    keys: "ctrl+shift+bracketright",
    label: "Next note",
    group: "Navigation",
    worksWhileTyping: true,
    guards: ["modal"],
    scopes: "notes-route",
  },
  ...RAIL_NAVIGATION_DEFINITIONS,
  {
    id: "journalFocusSearch",
    keys: "slash",
    label: "Search journal entries",
    description:
      "Put the caret in the journal search field. In the page view this opens Look back. A plain key, so it only fires while the caret is outside the entry. Typing a slash in today's entry is not affected.",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalToday",
    keys: "t",
    label: "Go to today's entry",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousDay",
    keys: "bracketleft",
    label: "Previous day",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextDay",
    keys: "bracketright",
    label: "Next day",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousWeek",
    keys: "shift+bracketleft",
    label: "Previous week",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextWeek",
    keys: "shift+bracketright",
    label: "Next week",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousMonth",
    keys: "alt+bracketleft",
    label: "Previous month",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextMonth",
    keys: "alt+bracketright",
    label: "Next month",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalPreviousYear",
    keys: "alt+shift+bracketleft",
    label: "Previous year",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextYear",
    keys: "alt+shift+bracketright",
    label: "Next year",
    description: JOURNAL_BRACKET_DESCRIPTION,
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalGoToDate",
    keys: "shift+d",
    label: "Go to date…",
    description:
      "Open a field that jumps to a day, month, or year from a typed expression like “next week thursday”, “312”, or “dec 2025”. A plain key, so it only fires while the caret is outside the entry.",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "journalNextView",
    keys: "shift+w",
    label: "Next journal view",
    description: "Switch between the Page, Stream and Month views of the journal.",
    group: "Journal",
    guards: ["modal"],
    scopes: "journal",
  },
  {
    id: "calendarDayView",
    keys: "d",
    label: "Day view",
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarWeekView",
    keys: "w",
    label: "Week view",
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarMonthView",
    keys: "m",
    label: "Month view",
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "calendarAgendaView",
    keys: "s",
    label: "Agenda view",
    group: "Calendar",
    guards: ["modal"],
    scopes: "calendar",
  },
  {
    id: "mediaViewWall",
    keys: "1",
    label: "Wall view",
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaViewDesk",
    keys: "2",
    label: "Desk view",
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaViewContext",
    keys: "3",
    label: "Context view",
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "mediaAdd",
    keys: "a",
    label: "Add media",
    group: "Media",
    guards: ["modal"],
    scopes: "media",
  },
  {
    id: "toggleMaximize",
    keys: "mod+enter",
    label: "Toggle maximize",
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "quitApp",
    keys: "mod+shift+q",
    label: "Quit",
    group: "General",
    worksWhileTyping: true,
  },
  {
    id: "zoomIn",
    keys: "mod+equal",
    label: "Zoom in",
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "zoomOut",
    keys: "mod+minus",
    label: "Zoom out",
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "zoomReset",
    keys: "mod+0",
    label: "Reset zoom",
    group: "View",
    worksWhileTyping: true,
  },
  {
    id: "insertLink",
    keys: "mod+k",
    secondaryKeys: "mod+shift+k",
    secondaryWorksWhileTyping: true,
    label: "Insert or edit link",
    description:
      "Wrap the selected text in a link, or edit the link under the caret. Shares mod+k with the command palette: with text selected the key inserts a link, and with none it opens the palette.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
    sharesComboWith: "toggleCommandPalette",
  },
  {
    id: "openLink",
    keys: "mod+shift+enter",
    label: "Open link",
    description:
      "Open the link under the caret or inside the selection, in Skriuw or the system browser depending on the editor setting. mod+click does the same with the mouse.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "commentOnSelection",
    keys: "mod+shift+m",
    label: "Comment on selection",
    description:
      "Attach a comment thread to the selected text, or open the thread the caret sits inside. The default key matches Notion. Google Docs' alt combos conflict with Linux window managers.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "nextAnnotation",
    keys: "mod+alt+arrowdown",
    label: "Next comment thread",
    description:
      "Move the caret to the next anchored comment thread in the note and open it. Wraps at the end.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "previousAnnotation",
    keys: "mod+alt+arrowup",
    label: "Previous comment thread",
    description:
      "Move the caret to the previous anchored comment thread in the note and open it. Wraps at the start.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "toggleChecklistItem",
    keys: "alt+shift+enter",
    label: "Toggle checklist item",
    description: "Toggle the checkbox containing the editor caret.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "jumpToLine",
    keys: "mod+g",
    label: "Jump to line",
    description:
      "Toggle the jump-to-line field. Both editors count the screen rows the note wraps into, so long paragraphs take several. A very long rendered note that is only partly laid out counts Markdown lines instead. Overrides Firefox's find-again default on web.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "toggleDiagramSource",
    keys: "mod+alt+p",
    label: "Toggle diagram source",
    description:
      "Flip the Mermaid code block under the caret between its rendered preview and its source. Enter on a selected preview opens the source. Escape in the source returns to the preview.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "changeCodeBlockLanguage",
    keys: "mod+alt+c",
    label: "Change code block language",
    description:
      "Open the language picker of the code block under the caret. Arrow keys or typing a name move through the list, Enter picks a language and Escape returns to the code.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "formatCodeBlock",
    keys: "shift+tab",
    label: "Format code block",
    description:
      "Format the code block under the caret in its language. Works for JavaScript, TypeScript, JSON, CSS, HTML, Markdown, YAML and PHP. The caret stays in the block.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "insertInlineMath",
    keys: "mod+alt+e",
    label: "Insert inline math",
    description:
      "Turn the selected text into inline math, or insert an empty formula and open its TeX field. On a selected formula it opens the field. Enter, Escape, or Tab return to the text.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "insertMathBlock",
    keys: "mod+alt+shift+e",
    label: "Insert math block",
    description:
      "Insert a display math block with a live KaTeX preview, using the selected text as its TeX. Typing $$ on its own line and pressing Enter does the same. Escape returns to the text.",
    group: "Editor",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "goToDocumentStart",
    keys: "ctrl+arrowup",
    label: "Jump to start of note",
    description:
      "Move the caret and scroll to the start of the note. VS Code scrolls the viewport with this combo instead. On macOS cmd+arrowup does this natively, so the default stays unregistered there.",
    group: "Editor",
    worksWhileTyping: true,
    platforms: ["windows", "linux"],
    boundInEditor: true,
  },
  {
    id: "goToDocumentEnd",
    keys: "ctrl+arrowdown",
    label: "Jump to end of note",
    description:
      "Move the caret and scroll to the end of the note. VS Code scrolls the viewport with this combo instead. On macOS cmd+arrowdown does this natively, so the default stays unregistered there.",
    group: "Editor",
    worksWhileTyping: true,
    platforms: ["windows", "linux"],
    boundInEditor: true,
  },
  {
    id: "findInNote",
    keys: "mod+f",
    label: "Find in note",
    description: "Toggle the find panel. A second press closes it and returns focus to the note.",
    group: "Editor search",
    worksWhileTyping: true,
    allScopes: ["notes-route", "note-focus"],
  },
  {
    id: "findAndReplaceInNote",
    keys: "mod+h",
    secondaryKeys: "mod+alt+f",
    secondaryWorksWhileTyping: true,
    label: "Find and replace in note",
    description:
      "Open the find panel with the replace row expanded. Overrides the browser's history shortcut on web. mod+alt+f is VS Code's macOS default, because cmd+h hides the app on macOS.",
    group: "Editor search",
    worksWhileTyping: true,
    allScopes: ["notes-route", "note-focus"],
  },
  {
    id: "searchMatchCase",
    keys: "alt+c",
    label: "Toggle match case",
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "searchWholeWord",
    keys: "alt+w",
    label: "Toggle whole word",
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "searchRegex",
    keys: "alt+r",
    label: "Toggle regular expression",
    group: "Editor search",
    worksWhileTyping: true,
    boundInEditor: true,
  },
  {
    id: "drawPen",
    keys: "p",
    label: "Pen",
    description: "Freehand ink at the current width.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawHighlighter",
    keys: "h",
    label: "Highlighter",
    description: "Freehand ink with a wide, translucent stroke.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawLine",
    keys: "l",
    label: "Line",
    description: "Drag a straight line. Shift snaps to 0, 45, and 90 degrees.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawRectangle",
    keys: "r",
    label: "Rectangle",
    description: "Drag a rectangle. Shift constrains it to a square.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawEllipse",
    keys: "o",
    label: "Ellipse",
    description: "Drag an ellipse. Shift constrains it to a circle.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawToggleFill",
    keys: "f",
    label: "Toggle shape fill",
    description: "Switch rectangles and ellipses between filled and border-only.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawEraser",
    keys: "e",
    label: "Eraser",
    description: "Drag over ink to remove whole elements.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawSelect",
    keys: "v",
    label: "Select and move",
    description: "Click to select an element, drag to move it.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawWidthDecrease",
    keys: "minus",
    label: "Thinner stroke",
    description: "Step the brush down to the previous width.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawWidthIncrease",
    keys: "equal",
    label: "Thicker stroke",
    description: "Step the brush up to the next width.",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkDefault",
    keys: "1",
    label: "Default ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewWall",
  },
  {
    id: "drawInkRed",
    keys: "2",
    label: "Red ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewDesk",
  },
  {
    id: "drawInkOrange",
    keys: "3",
    label: "Orange ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
    sharesComboWith: "mediaViewContext",
  },
  {
    id: "drawInkYellow",
    keys: "4",
    label: "Yellow ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkGreen",
    keys: "5",
    label: "Green ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkTeal",
    keys: "6",
    label: "Teal ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkBlue",
    keys: "7",
    label: "Blue ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
  {
    id: "drawInkViolet",
    keys: "8",
    label: "Violet ink",
    group: "Drawing",
    guards: ["modal"],
    scopes: "drawing",
    boundInEditor: true,
  },
];
