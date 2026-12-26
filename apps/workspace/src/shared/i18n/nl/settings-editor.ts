import type { settingsEditor as english } from "../en/settings-editor";
import type { Translation } from "../translate";

export const settingsEditor: Translation<typeof english> = {
  mathMacros: "Wiskundemacro's",
  mathMacrosDescription:
    "Definieer TeX-commando's voor deze werkruimte, één per regel: \\\\R = \\\\mathbb{R}. Gebruik #1 tot en met #9 voor argumenten. Macro's synchroniseren met je werkruimte.",
  mathMacrosPortability:
    "Bij Markdown-export blijven de macrocommando's staan, dus andere editors hebben dezelfde definities nodig. Scheikunde gebruikt mhchem.",
  tuneTheWritingSurfaceWithoutChanging:
    "Verander hoe de editor eruitziet zonder de inhoud van notities te wijzigen.",
  usedForNoteContentInThe: "Voor de inhoud van notities in de opgemaakte editor.",
  howMuchRoomEachLineOf: "Ruimte tussen tekstregels.",
  defaultToRawMarkdown: "Standaard in ruwe Markdown",
  newNotesOpenInTheRaw:
    "Nieuwe notities openen in de ruwe Markdown-editor. Wissel per notitie met mod+m.",
  modalEditingInBothEditorsNormal:
    "Modaal bewerken in beide editors: normal-, insert- en visual-modus met aantallen, operatoren, tekstobjecten, registers, punt-herhaling en :-commando's. Zet overal aan of uit met mod+alt+i.",
  blinkVimCursor: "Vim-cursor laten knipperen",
  blinkTheNormalmodeCursorInBoth:
    "Laat de cursor in de normal-modus knipperen, in de opgemaakte en de ruwe Markdown-editor.",
  keepTheLineYouAreTyping:
    "Houd de regel waarop je typt midden in beeld, in beide editors. Zet overal aan of uit met mod+shift+y.",
  dimOtherParagraphsInFocusMode: "Andere alinea's dimmen in focusmodus",
  focusModeModshiftfFadesEveryBlock:
    "De focusmodus (mod+shift+f) vervaagt elk blok behalve dat met de cursor. Werkt in de opgemaakte editor.",
  blockHandleOnHover: "Blokgreep bij aanwijzen",
  hoveringABlockShowsAGutter:
    "Als je een blok aanwijst verschijnt een greep om het te verslepen, eronder in te voegen of de acties te openen. Alt+pijl en het slash-menu blijven werken als dit uit staat.",
  openNotesInTabs: "Notities in tabbladen openen",
  everyNoteYouOpenGetsIts:
    "Elke notitie die je opent krijgt een eigen tabblad. Staat dit uit, dan vervangt een notitie het huidige tabblad.",
  openLinksInSkriuw: "Links in Skriuw openen",
  linksOpenInASkriuwBrowser:
    "Links openen in een browservenster van Skriuw in plaats van je systeembrowser. Het linkmenu biedt altijd ook de andere optie.",
  emptyNotePrompt: "Tekst bij lege notitie",
  shownBeforeANoteHasContent: "Zichtbaar zolang een notitie leeg is.",
  dailyWordGoal: "Dagelijks woordendoel",
  showsQuietProgressInTheJournal:
    "Toont je voortgang naast de dagboeknotitie en telt doeldagen mee in de statistieken. Een wijziging geldt vanaf vandaag. Eerdere dagen houden het doel dat ze hadden.",
  mathMacrosSaved: "Wiskundemacro's opgeslagen.",
  mathMacrosCouldNotBeSaved: "Wiskundemacro's konden niet worden opgeslagen. Probeer het opnieuw.",
  rMathbbrnormLeftlvert1Rightrvert:
    "\\\\R = \\\\mathbb{R}\n\\\norm = \\\\left\\\\lVert #1 \\\\right\\\\rVert",
  saveMathMacros: "Wiskundemacro's opslaan",
  customDailyWordGoal: "Eigen dagelijks woordendoel",
  mathKeywords: "katex latex tex wiskunde math mhchem",
  workspaceMacros: "Macro's van de werkruimte",
  checkingMacros: "Macro's controleren…",
  notificationsUnsupported:
    "Deze browser kan geen meldingen tonen. Zet Skriuw op een iPhone of iPad op het beginscherm en open hem daarvandaan.",
  notificationsBlocked:
    "Meldingen zijn geblokkeerd. Sta ze voor Skriuw toe in de site-instellingen van je browser.",
  notificationsPush:
    "Aan. Zolang je aangemeld bent komen herinneringen ook binnen als Skriuw dicht is.",
  notificationsOpen: "Aan zolang Skriuw open is.",
  notificationsOffer: "Krijg een melding voor een afspraak begint, ook als Skriuw dicht is.",
  eventReminders: "Herinneringen voor afspraken",
  allowNotifications: "Meldingen toestaan",
  setUpPush: "Push instellen",
  goalOff: "Uit",
  goalWords: "{{words}} woorden",
  goalCustom: "Eigen",
  preferences: "Editorvoorkeuren",
  typography: "Typografie",
  typographyKeywords: "lettertype schreefloos schreef monospace regelafstand krap ruim",
  editorFont: "Lettertype van de editor",
  lineSpacing: "Regelafstand",
  writing: "Schrijven",
  writingKeywords: "tekst lege notitie vim modaal regelnummers",
  lineNumbers: "Regelnummers",
  lineNumbersDetail:
    "Nummer elke regel in de linkermarge van de opgemaakte editor. Elke regel van een codeblok telt, en een afbeelding of tabelrij telt als één regel.",
  rawLineNumbers: "Regelnummers in ruwe Markdown",
  rawLineNumbersDetail: "Nummer elke regel in de ruwe Markdown-editor.",
  vimKeybindings: "Vim-toetsen",
  vimCursor: "Vim-cursor",
  focus: "Focus",
  focusKeywords: "typewriter dimmen alinea's focus",
  typewriterScrolling: "Typemachinescrollen",
  blocksAndTabs: "Blokken en tabbladen",
  blocksTabsLinks: "Blokken, tabbladen en links",
  blocksKeywords: "blokgreep slepen tabbladen links browser",
  journal: "Dagboek",
  journalKeywords: "dagelijks woordendoel aantal reeks agenda voorbeeld afspraken",
  calendarPreview: "Agenda (voorproefje)",
  calendarPreviewDetail:
    "Vervang het dagboek door een agenda met je dagboek, je taken en je eigen afspraken.",
  goalRange: "1 tot {{max}}",
  sampleHeading: "Weekoverzicht",
  sampleBody: "Drie dingen zijn deze week opgeschoten. De leeslijst heeft eindelijk een volgo",
  sampleCursorLetter: "r",
  sampleEnd: "de.",
  theCursorStyleUsedInNormal: "De vorm van de cursor in de normal- en visual-modus.",
};
