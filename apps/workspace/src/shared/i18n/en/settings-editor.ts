export const settingsEditor = {
  mathMacros: "Math macros",
  mathMacrosDescription:
    "Define workspace TeX commands, one per line: \\R = \\mathbb{R}. Use #1 through #9 for arguments. Macros sync with your workspace.",
  mathMacrosPortability:
    "Markdown exports keep macro commands, so other editors need the same definitions. Chemistry uses mhchem.",
  tuneTheWritingSurfaceWithoutChanging:
    "Change how the editor looks without changing note content.",
  usedForNoteContentInThe: "Used for note content in the rendered editor.",
  howMuchRoomEachLineOf: "Space between lines of text.",
  defaultToRawMarkdown: "Default to raw Markdown",
  newNotesOpenInTheRaw: "New notes open in the raw Markdown editor. Toggle any note with mod+m.",
  modalEditingInBothEditorsNormal:
    "Modal editing in both editors: normal, insert, and visual modes with counts, operators, text objects, registers, dot repeat, and : commands. Toggle anywhere with mod+alt+i.",
  blinkVimCursor: "Blink Vim cursor",
  blinkTheNormalmodeCursorInBoth:
    "Blink the normal-mode cursor in both rendered and raw Markdown editors.",
  keepTheLineYouAreTyping:
    "Keep the line you are typing on in the middle of the screen, in both editors. Toggle anywhere with mod+shift+y.",
  dimOtherParagraphsInFocusMode: "Dim other paragraphs in focus mode",
  focusModeModshiftfFadesEveryBlock:
    "Focus mode (mod+shift+f) fades every block except the one holding the caret. Applies to the rendered editor.",
  blockHandleOnHover: "Block handle on hover",
  hoveringABlockShowsAGutter:
    "Hovering a block shows a gutter to drag it somewhere else, insert below it, or open its actions. Alt+Arrow and the slash menu keep working when this is off.",
  openNotesInTabs: "Open notes in tabs",
  everyNoteYouOpenGetsIts:
    "Every note you open gets its own tab. When off, opening a note replaces the current tab.",
  openLinksInSkriuw: "Open links in Skriuw",
  linksOpenInASkriuwBrowser:
    "Links open in a Skriuw browser window instead of your system browser. The link menu always offers the other one too.",
  emptyNotePrompt: "Empty note prompt",
  shownBeforeANoteHasContent: "Shown before a note has content.",
  dailyWordGoal: "Daily word goal",
  showsQuietProgressInTheJournal:
    "Shows progress beside the journal entry and counts goal days in the stats. A change applies from today. Earlier days keep the goal they had.",
  mathMacrosSaved: "Math macros saved.",
  mathMacrosCouldNotBeSaved: "Math macros could not be saved. Try again.",
  rMathbbrnormLeftlvert1Rightrvert: "\\R = \\mathbb{R}\n\\norm = \\left\\lVert #1 \\right\\rVert",
  saveMathMacros: "Save math macros",
  customDailyWordGoal: "Custom daily word goal",
  mathKeywords: "katex latex tex math mhchem",
  workspaceMacros: "Workspace macros",
  checkingMacros: "Checking macros…",
  notificationsUnsupported:
    "This browser cannot show notifications. On an iPhone or iPad, add Skriuw to the Home Screen and open it from there.",
  notificationsBlocked:
    "Notifications are blocked. Allow them for Skriuw in the browser's site settings.",
  notificationsPush: "On. While you are signed in, reminders also arrive when Skriuw is closed.",
  notificationsOpen: "On while Skriuw is open.",
  notificationsOffer: "Get a notification before an event starts, also when Skriuw is closed.",
  eventReminders: "Event reminders",
  allowNotifications: "Allow notifications",
  setUpPush: "Set up push",
  goalOff: "Off",
  goalWords: "{{words}} words",
  goalCustom: "Custom",
  preferences: "Editor preferences",
  typography: "Typography",
  typographyKeywords: "font sans serif mono line spacing cozy comfortable relaxed",
  editorFont: "Editor font",
  lineSpacing: "Line spacing",
  writing: "Writing",
  writingKeywords: "placeholder vim modal line numbers gutter",
  lineNumbers: "Line numbers",
  lineNumbersDetail:
    "Number every line in the left margin of the rendered editor. Each line of a code block counts, and an image or table row counts as one.",
  rawLineNumbers: "Line numbers in raw Markdown",
  rawLineNumbersDetail: "Number every row in the raw Markdown editor.",
  vimKeybindings: "Vim keybindings",
  vimCursor: "Vim cursor",
  focus: "Focus",
  focusKeywords: "typewriter dim paragraphs",
  typewriterScrolling: "Typewriter scrolling",
  blocksAndTabs: "Blocks and tabs",
  blocksTabsLinks: "Blocks, tabs and links",
  blocksKeywords: "block handle drag gutter tabs links browser",
  journal: "Journal",
  journalKeywords: "daily word goal target count streak calendar preview events",
  calendarPreview: "Calendar preview",
  calendarPreviewDetail:
    "Replace the Journal with a calendar that holds your diary, your tasks and your own events.",
  goalRange: "1 to {{max}}",
  sampleHeading: "Weekly review",
  sampleBody: "Three things moved this week. The reading list finally has an ord",
  sampleCursorLetter: "e",
  sampleEnd: "r.",
  theCursorStyleUsedInNormal: "The cursor shape used in normal and visual modes.",
} as const;
