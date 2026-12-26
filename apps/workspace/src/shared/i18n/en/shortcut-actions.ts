export const shortcutActions = {
  openLastTab: "Go to last tab",
  toggleCommandPalette: "Open command palette",
  showShortcutHelp: "Show keyboard shortcuts",
  showShortcutHelpDescription:
    "Open the cheat sheet that lists every shortcut by area, with the keys currently bound. It also works from inside a note. Escape or a second press closes it.",
  createNote: "New note",
  createNoteFromTemplate: "New note from template",
  createNoteFromTemplateDescription:
    "Open the template picker and create a note from the chosen template. mod+n creates a blank note.",
  createFolder: "New folder",
  createTag: "New tag",
  createPerson: "New person",
  togglePinNote: "Pin or unpin current note",
  togglePinNoteDescription:
    "Pin or unpin the current note. While the sidebar tree has focus it targets the focused row instead of the note the editor shows.",
  toggleLockNote: "Lock or unlock current note",
  toggleLockNoteDescription:
    "Lock the current note behind your PIN, or unlock it permanently. While the sidebar tree has focus it targets the focused row instead of the note the editor shows.",
  lockNotesNow: "Lock notes now",
  lockNotesNowDescription: "Discard the lock key for this session and close every locked note.",
  renameCurrentNote: "Rename current note",
  trashCurrentNote: "Move current note to trash",
  trashCurrentNoteDescription:
    "Move the current note to trash. Does nothing while the caret is in a note or text field, so mod+backspace still deletes a word there.",
  duplicateCurrentNote: "Duplicate current note",
  duplicateCurrentNoteDescription:
    "Duplicate the sidebar's focused note, or the open one, and rename the copy. Overrides the browser's bookmark-all-tabs default on web.",
  importMarkdownFile: "Import markdown file",
  importMarkdownFileDescription:
    "Import a single .md, .markdown, or .txt file as a new note, through the same pipeline as Import notes from folder. Flushes pending edits first and ignores a second press while an import is already running.",
  toggleAnnotateMode: "Annotate note",
  toggleAnnotateModeDescription:
    "Draw over the whole note. Escape leaves annotate mode and returns focus to the text.",
  repeatAiAction: "AI: Repeat last action",
  repeatAiActionDescription:
    "Run the last AI action again with the same instruction: selection actions against the current selection, note actions against the current note. Disabled until an action has run this session, and while AI is off.",
  dictate: "Dictate",
  dictateDescription:
    "Start dictating at the caret. Space pauses, Enter inserts the text, 1 to 5 pick a style, and Escape cancels.",
  toggleEditorMode: "Toggle raw Markdown mode",
  toggleVimMode: "Toggle Vim mode",
  toggleVimModeDescription:
    "Modal Vim editing in the rendered editor and in raw Markdown mode. Escape returns to normal mode. i, a, o and similar keys enter insert mode.",
  toggleFocusMode: "Toggle focus mode",
  toggleFocusModeDescription:
    "Hide the rail, sidebar, inspector, tab strip, and toolbar so only the note remains. The same keys or Escape restore the workspace. With Vim on, Escape goes to Vim.",
  toggleOnScreenKeyboard: "Toggle on-screen keyboard",
  toggleOnScreenKeyboardDescription:
    "Show or hide the on-screen keyboard dock under the workspace. It types into the editor you last focused. Not available on the phone-width layout; some Linux desktops claim mod+alt+k, so rebind if the OS wins.",
  toggleTypewriterScrolling: "Toggle typewriter scrolling",
  toggleTypewriterScrollingDescription:
    "Keep the caret line vertically centred while typing, in the rendered editor and in raw Markdown mode.",
  closeTab: "Close tab",
  reopenClosedTab: "Reopen closed tab",
  reopenClosedTabDescription:
    "Reopen the last tab closed in this pane at its old position, up to the ten most recent. It undoes Close tab. Browsers use ctrl+shift+t for this, but here that key is New tag.",
  moveTabLeft: "Move tab left",
  moveTabLeftDescription:
    "Move the active tab one position left, wrapping at the ends. Browsers reserve this combo for their own tabs, so it works on desktop and may not work on the web.",
  moveTabRight: "Move tab right",
  moveTabRightDescription:
    "Move the active tab one position right, wrapping at the ends. Browsers reserve this combo for their own tabs, so it works on desktop and may not work on the web.",
  nextTab: "Next tab",
  previousTab: "Previous tab",
  openBeside: "Split vertically",
  openBesideDescription:
    "Open the current note in a second pane beside this one. With a split already open, it only arranges the panes side by side and keeps what each one shows.",
  openBelow: "Split horizontally",
  openBelowDescription:
    "Open the current note in a second pane below this one. With a split already open, it only stacks the panes and keeps what each one shows.",
  closeSplit: "Close split view",
  cyclePaneNext: "Cycle to next pane",
  cyclePaneNextDescription:
    "Move keyboard focus to the next pane, wrapping at the end. Some Linux desktops claim ctrl+alt+tab for their own window switching, so rebind if the OS wins.",
  cyclePanePrevious: "Cycle to previous pane",
  cyclePanePreviousDescription:
    "Move keyboard focus to the previous pane, wrapping at the start. Some Linux desktops claim ctrl+alt+tab for their own window switching, so rebind if the OS wins.",
  openSettings: "Open settings",
  toggleSidebar: "Toggle sidebar",
  toggleRailLabels: "Toggle rail labels",
  toggleRailLabelsDescription:
    "Widen the navigation rail to show each destination's name and shortcut, or narrow it back to icons.",
  toggleMetadata: "Toggle metadata panel",
  focusSidebar: "Focus sidebar",
  searchNotes: "Search notes",
  searchNotesDescription:
    "Open the search field in the notes sidebar and put the caret in it. The sidebar opens first when it is hidden.",
  openSpaceSwitcher: "Switch space",
  openSpaceSwitcherDescription: "Open the space switcher at the top of the notes sidebar.",
  createSpace: "New space",
  createSpaceDescription:
    "Name a new space in the notes sidebar, or pick the folder that becomes one.",
  collapseAllFolders: "Collapse all folders",
  collapseAllFoldersDescription:
    "Collapse every folder in the sidebar tree. This is the shifted version of mod+e, which focuses the sidebar.",
  focusEditor: "Focus editor",
  focusEditorDescription:
    "Focus the editor content. With a split open, it returns to the pane that had focus last. It works on notes only, so the plain-key alternate stays off the journal, where / opens the entry search.",
  focusMainContent: "Focus main content",
  focusMainContentDescription:
    "Move keyboard focus into the main content area of the current view: the open note's editor on the notes route, the view itself everywhere else. Plain keys, so it never fires while typing.",
  focusPaneLeft: "Focus pane to the left",
  focusPaneLeftDescription:
    "Move keyboard focus to the split pane on the left. Three modifiers keep it clear of native word and line motion. Some Linux desktops and macOS apps claim mod+alt+arrows, so rebind it if the OS wins.",
  focusPaneRight: "Focus pane to the right",
  focusPaneRightDescription:
    "Move keyboard focus to the split pane on the right. Three modifiers keep it clear of native word and line motion. Some Linux desktops and macOS apps claim mod+alt+arrows, so rebind it if the OS wins.",
  focusMetadata: "Focus metadata panel",
  previousNote: "Previous note",
  nextNote: "Next note",
  journalFocusSearch: "Search journal entries",
  journalFocusSearchDescription:
    "Put the caret in the journal search field. In the page view this opens Look back. A plain key, so it only fires while the caret is outside the entry. Typing a slash in today's entry is not affected.",
  journalToday: "Go to today's entry",
  journalPreviousDay: "Previous day",
  journalNextDay: "Next day",
  journalPreviousWeek: "Previous week",
  journalNextWeek: "Next week",
  journalPreviousMonth: "Previous month",
  journalNextMonth: "Next month",
  journalPreviousYear: "Previous year",
  journalNextYear: "Next year",
  journalGoToDate: "Go to date…",
  journalGoToDateDescription:
    "Open a field that jumps to a day, month, or year from a typed expression like “next week thursday”, “312”, or “dec 2025”. A plain key, so it only fires while the caret is outside the entry.",
  journalNextView: "Next journal view",
  journalNextViewDescription: "Switch between the Page, Stream and Month views of the journal.",
  calendarDayView: "Day view",
  calendarWeekView: "Week view",
  calendarMonthView: "Month view",
  calendarAgendaView: "Agenda view",
  mediaViewWall: "Wall view",
  mediaViewDesk: "Desk view",
  mediaViewContext: "Context view",
  mediaAdd: "Add media",
  toggleMaximize: "Toggle maximize",
  quitApp: "Quit",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Reset zoom",
  insertLink: "Insert or edit link",
  insertLinkDescription:
    "Wrap the selected text in a link, or edit the link under the caret. Shares mod+k with the command palette: with text selected the key inserts a link, and with none it opens the palette.",
  openLink: "Open link",
  openLinkDescription:
    "Open the link under the caret or inside the selection, in Skriuw or the system browser depending on the editor setting. mod+click does the same with the mouse.",
  commentOnSelection: "Comment on selection",
  commentOnSelectionDescription:
    "Attach a comment thread to the selected text, or open the thread the caret sits inside. The default key matches Notion. Google Docs' alt combos conflict with Linux window managers.",
  nextAnnotation: "Next comment thread",
  nextAnnotationDescription:
    "Move the caret to the next anchored comment thread in the note and open it. Wraps at the end.",
  previousAnnotation: "Previous comment thread",
  previousAnnotationDescription:
    "Move the caret to the previous anchored comment thread in the note and open it. Wraps at the start.",
  toggleChecklistItem: "Toggle checklist item",
  toggleChecklistItemDescription: "Toggle the checkbox containing the editor caret.",
  jumpToLine: "Jump to line",
  jumpToLineDescription:
    "Toggle the jump-to-line field. Both editors count the screen rows the note wraps into, so long paragraphs take several. A very long rendered note that is only partly laid out counts Markdown lines instead. Overrides Firefox's find-again default on web.",
  toggleDiagramSource: "Toggle diagram source",
  toggleDiagramSourceDescription:
    "Flip the Mermaid code block under the caret between its rendered preview and its source. Enter on a selected preview opens the source. Escape in the source returns to the preview.",
  changeCodeBlockLanguage: "Change code block language",
  changeCodeBlockLanguageDescription:
    "Open the language picker of the code block under the caret. Arrow keys or typing a name move through the list, Enter picks a language and Escape returns to the code.",
  formatCodeBlock: "Format code block",
  formatCodeBlockDescription:
    "Format the code block under the caret in its language. Works for JavaScript, TypeScript, JSON, CSS, HTML, Markdown, YAML and PHP. The caret stays in the block.",
  insertInlineMath: "Insert inline math",
  insertInlineMathDescription:
    "Turn the selected text into inline math, or insert an empty formula and open its TeX field. On a selected formula it opens the field. Enter, Escape, or Tab return to the text.",
  insertMathBlock: "Insert math block",
  insertMathBlockDescription:
    "Insert a display math block with a live KaTeX preview, using the selected text as its TeX. Typing $$ on its own line and pressing Enter does the same. Escape returns to the text.",
  goToDocumentStart: "Jump to start of note",
  goToDocumentStartDescription:
    "Move the caret and scroll to the start of the note. VS Code scrolls the viewport with this combo instead. On macOS cmd+arrowup does this natively, so the default stays unregistered there.",
  goToDocumentEnd: "Jump to end of note",
  goToDocumentEndDescription:
    "Move the caret and scroll to the end of the note. VS Code scrolls the viewport with this combo instead. On macOS cmd+arrowdown does this natively, so the default stays unregistered there.",
  findInNote: "Find in note",
  findInNoteDescription:
    "Toggle the find panel. A second press closes it and returns focus to the note.",
  findAndReplaceInNote: "Find and replace in note",
  findAndReplaceInNoteDescription:
    "Open the find panel with the replace row expanded. Overrides the browser's history shortcut on web. mod+alt+f is VS Code's macOS default, because cmd+h hides the app on macOS.",
  searchMatchCase: "Toggle match case",
  searchWholeWord: "Toggle whole word",
  searchRegex: "Toggle regular expression",
  drawPen: "Pen",
  drawPenDescription: "Freehand ink at the current width.",
  drawHighlighter: "Highlighter",
  drawHighlighterDescription: "Freehand ink with a wide, translucent stroke.",
  drawLine: "Line",
  drawLineDescription: "Drag a straight line. Shift snaps to 0, 45, and 90 degrees.",
  drawRectangle: "Rectangle",
  drawRectangleDescription: "Drag a rectangle. Shift constrains it to a square.",
  drawEllipse: "Ellipse",
  drawEllipseDescription: "Drag an ellipse. Shift constrains it to a circle.",
  drawToggleFill: "Toggle shape fill",
  drawToggleFillDescription: "Switch rectangles and ellipses between filled and border-only.",
  drawEraser: "Eraser",
  drawEraserDescription: "Drag over ink to remove whole elements.",
  drawSelect: "Select and move",
  drawSelectDescription: "Click to select an element, drag to move it.",
  drawWidthDecrease: "Thinner stroke",
  drawWidthDecreaseDescription: "Step the brush down to the previous width.",
  drawWidthIncrease: "Thicker stroke",
  drawWidthIncreaseDescription: "Step the brush up to the next width.",
  drawInkDefault: "Default ink",
  drawInkRed: "Red ink",
  drawInkOrange: "Orange ink",
  drawInkYellow: "Yellow ink",
  drawInkGreen: "Green ink",
  drawInkTeal: "Teal ink",
  drawInkBlue: "Blue ink",
  drawInkViolet: "Violet ink",
  tabIndexDescription:
    "Activate the tab at this position in the focused pane. Alt avoids the mod+digit focus and zoom bindings. Browsers reserve ctrl+digits for their own tabs, so this works on desktop and may not work on the web.",
  journalBracketDescription:
    "The bracket keys move through the journal: a bracket alone moves one day, shift one week, alt one month, and alt+shift one year. Months and years keep the day of the month, or use the last day of a shorter month. Every key is on the main block of a 60% keyboard. None fires while the caret is in the entry.",
  goToTab: "Go to tab {{position}}",
  showAllNotes: "Show all notes",
  showAllNotesDescription: "Show every note in the sidebar instead of one space.",
  goToSpace: "Go to space {{position}}",
  goToSpaceDescription: "Show the space at this position of the switcher in the sidebar.",
  goToDestination: "Go to {{destination}}",
  goToDestinationDescription: "Go to {{destination}}.",
  goToDestinationSequenceDescription:
    "Go to {{destination}}. Also fires as g then t then {{position}}.",
  groupGeneral: "General",
  groupWorkspace: "Workspace",
  groupTabs: "Tabs",
  groupNavigation: "Navigation",
  groupJournal: "Journal",
  groupCalendar: "Calendar",
  groupMedia: "Media",
  groupEditor: "Editor",
  groupEditorSearch: "Editor search",
  groupDrawing: "Drawing",
  groupSpaces: "Spaces",
  groupView: "View",
} as const;
