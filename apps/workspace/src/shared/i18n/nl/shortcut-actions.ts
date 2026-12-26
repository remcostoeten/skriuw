import type { shortcutActions as english } from "../en/shortcut-actions";
import type { Translation } from "../translate";

export const shortcutActions: Translation<typeof english> = {
  openLastTab: "Naar laatste tabblad",
  toggleCommandPalette: "Opdrachtenpalet openen",
  showShortcutHelp: "Sneltoetsen tonen",
  showShortcutHelpDescription:
    "Open het spiekblad met elke sneltoets per onderdeel en de toetsen die er nu aan hangen. Werkt ook vanuit een notitie. Escape of nog een keer drukken sluit het.",
  createNote: "Nieuwe notitie",
  createNoteFromTemplate: "Nieuwe notitie uit sjabloon",
  createNoteFromTemplateDescription:
    "Open de sjabloonkiezer en maak een notitie van het gekozen sjabloon. mod+n maakt een lege notitie.",
  createFolder: "Nieuwe map",
  createTag: "Nieuwe tag",
  createPerson: "Nieuwe persoon",
  togglePinNote: "Huidige notitie vast- of losmaken",
  togglePinNoteDescription:
    "Maak de huidige notitie vast of los. Heeft de boom in de zijbalk de focus, dan geldt het voor de rij met focus in plaats van de notitie in de editor.",
  toggleLockNote: "Huidige notitie vergrendelen of ontgrendelen",
  toggleLockNoteDescription:
    "Vergrendel de huidige notitie met je pincode, of ontgrendel hem voorgoed. Heeft de boom in de zijbalk de focus, dan geldt het voor de rij met focus in plaats van de notitie in de editor.",
  lockNotesNow: "Notities nu vergrendelen",
  lockNotesNowDescription:
    "Vergeet de vergrendelsleutel voor deze sessie en sluit elke vergrendelde notitie.",
  renameCurrentNote: "Huidige notitie hernoemen",
  trashCurrentNote: "Huidige notitie naar de prullenbak",
  trashCurrentNoteDescription:
    "Verplaats de huidige notitie naar de prullenbak. Doet niets terwijl de cursor in een notitie of tekstveld staat, dus mod+backspace wist daar nog steeds een woord.",
  duplicateCurrentNote: "Huidige notitie dupliceren",
  duplicateCurrentNoteDescription:
    "Dupliceer de notitie met focus in de zijbalk, of de geopende, en hernoem de kopie. Gaat in de browser voor op ‘alle tabbladen bladwijzeren’.",
  importMarkdownFile: "Markdown-bestand importeren",
  importMarkdownFileDescription:
    "Importeer één .md-, .markdown- of .txt-bestand als nieuwe notitie, op dezelfde manier als notities uit een map. Bewaart eerst openstaande wijzigingen en negeert een tweede druk zolang een import loopt.",
  toggleAnnotateMode: "Notitie annoteren",
  toggleAnnotateModeDescription:
    "Teken over de hele notitie. Escape verlaat de annotatiemodus en zet de focus terug op de tekst.",
  repeatAiAction: "AI: laatste actie herhalen",
  repeatAiActionDescription:
    "Voer de laatste AI-actie opnieuw uit met dezelfde instructie: selectie-acties op de huidige selectie, notitie-acties op de huidige notitie. Uitgeschakeld tot er deze sessie een actie is uitgevoerd, en zolang AI uit staat.",
  dictate: "Dicteren",
  dictateDescription:
    "Begin met dicteren bij de cursor. Spatie pauzeert, Enter voegt de tekst in, 1 tot en met 5 kiest een stijl en Escape annuleert.",
  toggleEditorMode: "Ruwe Markdown aan of uit",
  toggleVimMode: "Vim-modus aan of uit",
  toggleVimModeDescription:
    "Modaal bewerken met Vim in de opgemaakte editor en in ruwe Markdown. Escape gaat terug naar de normal-modus. i, a, o en vergelijkbare toetsen starten de insert-modus.",
  toggleFocusMode: "Focusmodus aan of uit",
  toggleFocusModeDescription:
    "Verberg de navigatiebalk, zijbalk, details, tabbladen en werkbalk zodat alleen de notitie overblijft. Dezelfde toetsen of Escape zetten de werkruimte terug. Met Vim aan gaat Escape naar Vim.",
  toggleOnScreenKeyboard: "Schermtoetsenbord aan of uit",
  toggleOnScreenKeyboardDescription:
    "Toon of verberg het schermtoetsenbord onder de werkruimte. Het typt in de editor die je het laatst gebruikte. Niet beschikbaar op telefoonbreedte; sommige Linux-desktops gebruiken mod+alt+k al, koppel dan een andere toets.",
  toggleTypewriterScrolling: "Typemachinescrollen aan of uit",
  toggleTypewriterScrollingDescription:
    "Houd de regel met de cursor verticaal in het midden tijdens het typen, in de opgemaakte editor en in ruwe Markdown.",
  closeTab: "Tabblad sluiten",
  reopenClosedTab: "Gesloten tabblad heropenen",
  reopenClosedTabDescription:
    "Heropen het laatst gesloten tabblad in dit paneel op zijn oude plek, tot de tien meest recente. Het maakt Tabblad sluiten ongedaan. Browsers gebruiken hier ctrl+shift+t voor, maar hier is dat Nieuwe tag.",
  moveTabLeft: "Tabblad naar links",
  moveTabLeftDescription:
    "Verplaats het actieve tabblad één plek naar links, met doorloop aan de uiteinden. Browsers houden deze combinatie voor hun eigen tabbladen, dus het werkt op de desktop en mogelijk niet op het web.",
  moveTabRight: "Tabblad naar rechts",
  moveTabRightDescription:
    "Verplaats het actieve tabblad één plek naar rechts, met doorloop aan de uiteinden. Browsers houden deze combinatie voor hun eigen tabbladen, dus het werkt op de desktop en mogelijk niet op het web.",
  nextTab: "Volgend tabblad",
  previousTab: "Vorig tabblad",
  openBeside: "Verticaal splitsen",
  openBesideDescription:
    "Open de huidige notitie in een tweede paneel ernaast. Is er al een splitsing, dan worden de panelen alleen naast elkaar gezet en blijft de inhoud staan.",
  openBelow: "Horizontaal splitsen",
  openBelowDescription:
    "Open de huidige notitie in een tweede paneel eronder. Is er al een splitsing, dan worden de panelen alleen onder elkaar gezet en blijft de inhoud staan.",
  closeSplit: "Gesplitste weergave sluiten",
  cyclePaneNext: "Naar volgend paneel",
  cyclePaneNextDescription:
    "Zet de toetsenbordfocus op het volgende paneel, met doorloop aan het eind. Sommige Linux-desktops gebruiken ctrl+alt+tab om tussen vensters te wisselen, koppel dan een andere toets.",
  cyclePanePrevious: "Naar vorig paneel",
  cyclePanePreviousDescription:
    "Zet de toetsenbordfocus op het vorige paneel, met doorloop aan het begin. Sommige Linux-desktops gebruiken ctrl+alt+tab om tussen vensters te wisselen, koppel dan een andere toets.",
  openSettings: "Instellingen openen",
  toggleSidebar: "Zijbalk tonen of verbergen",
  toggleRailLabels: "Labels van de navigatiebalk aan of uit",
  toggleRailLabelsDescription:
    "Maak de navigatiebalk breder om de naam en sneltoets van elke bestemming te tonen, of weer smal met alleen pictogrammen.",
  toggleMetadata: "Detailpaneel tonen of verbergen",
  focusSidebar: "Naar de zijbalk",
  searchNotes: "Notities zoeken",
  searchNotesDescription:
    "Open het zoekveld in de zijbalk met notities en zet de cursor erin. Een verborgen zijbalk gaat eerst open.",
  openSpaceSwitcher: "Van ruimte wisselen",
  openSpaceSwitcherDescription: "Open de ruimtekiezer boven aan de zijbalk met notities.",
  createSpace: "Nieuwe ruimte",
  createSpaceDescription:
    "Geef een nieuwe ruimte een naam in de zijbalk, of kies de map die er een wordt.",
  collapseAllFolders: "Alle mappen inklappen",
  collapseAllFoldersDescription:
    "Klap elke map in de boom van de zijbalk in. Dit is de shift-variant van mod+e, dat de zijbalk de focus geeft.",
  focusEditor: "Naar de editor",
  focusEditorDescription:
    "Zet de focus op de inhoud van de editor. Bij een splitsing gaat hij terug naar het paneel dat het laatst de focus had. Werkt alleen bij notities, dus de losse toets blijft weg uit het dagboek, waar / het zoeken opent.",
  focusMainContent: "Naar de hoofdinhoud",
  focusMainContentDescription:
    "Zet de toetsenbordfocus in de hoofdinhoud van de huidige weergave: bij notities de editor van de geopende notitie, elders de weergave zelf. Gewone toetsen, dus nooit tijdens het typen.",
  focusPaneLeft: "Naar het linkerpaneel",
  focusPaneLeftDescription:
    "Zet de toetsenbordfocus op het paneel links. Drie modificatietoetsen houden het vrij van bewegen per woord en regel. Sommige Linux-desktops en macOS-apps gebruiken mod+alt+pijlen, koppel dan een andere toets.",
  focusPaneRight: "Naar het rechterpaneel",
  focusPaneRightDescription:
    "Zet de toetsenbordfocus op het paneel rechts. Drie modificatietoetsen houden het vrij van bewegen per woord en regel. Sommige Linux-desktops en macOS-apps gebruiken mod+alt+pijlen, koppel dan een andere toets.",
  focusMetadata: "Naar het detailpaneel",
  previousNote: "Vorige notitie",
  nextNote: "Volgende notitie",
  journalFocusSearch: "Dagboek doorzoeken",
  journalFocusSearchDescription:
    "Zet de cursor in het zoekveld van het dagboek. In de paginaweergave opent dit Terugblik. Een gewone toets, dus alleen als de cursor buiten de notitie staat. Een schuine streep typen in de notitie van vandaag verandert niet.",
  journalToday: "Naar de notitie van vandaag",
  journalPreviousDay: "Vorige dag",
  journalNextDay: "Volgende dag",
  journalPreviousWeek: "Vorige week",
  journalNextWeek: "Volgende week",
  journalPreviousMonth: "Vorige maand",
  journalNextMonth: "Volgende maand",
  journalPreviousYear: "Vorig jaar",
  journalNextYear: "Volgend jaar",
  journalGoToDate: "Ga naar datum…",
  journalGoToDateDescription:
    "Open een veld dat met een getypte uitdrukking naar een dag, maand of jaar springt, zoals “next week thursday”, “312” of “dec 2025”. Een gewone toets, dus alleen als de cursor buiten de notitie staat.",
  journalNextView: "Volgende dagboekweergave",
  journalNextViewDescription: "Wissel tussen de weergaven Pagina, Stroom en Maand van het dagboek.",
  calendarDayView: "Dagweergave",
  calendarWeekView: "Weekweergave",
  calendarMonthView: "Maandweergave",
  calendarAgendaView: "Agendalijst",
  mediaViewWall: "Muurweergave",
  mediaViewDesk: "Bureauweergave",
  mediaViewContext: "Contextweergave",
  mediaAdd: "Media toevoegen",
  toggleMaximize: "Maximaliseren aan of uit",
  quitApp: "Afsluiten",
  zoomIn: "Inzoomen",
  zoomOut: "Uitzoomen",
  zoomReset: "Zoom herstellen",
  insertLink: "Link invoegen of bewerken",
  insertLinkDescription:
    "Maak van de selectie een link, of bewerk de link onder de cursor. Deelt mod+k met het opdrachtenpalet: met geselecteerde tekst voegt de toets een link in, zonder selectie opent hij het palet.",
  openLink: "Link openen",
  openLinkDescription:
    "Open de link onder de cursor of in de selectie, in Skriuw of in de systeembrowser, afhankelijk van de editorinstelling. mod+klik doet hetzelfde met de muis.",
  commentOnSelection: "Opmerking bij selectie",
  commentOnSelectionDescription:
    "Voeg een opmerkingendraad toe aan de geselecteerde tekst, of open de draad waar de cursor in staat. De standaardtoets komt overeen met Notion. De alt-combinaties van Google Docs botsen met vensterbeheer onder Linux.",
  nextAnnotation: "Volgende opmerkingendraad",
  nextAnnotationDescription:
    "Zet de cursor bij de volgende opmerkingendraad in de notitie en open hem. Loopt door aan het eind.",
  previousAnnotation: "Vorige opmerkingendraad",
  previousAnnotationDescription:
    "Zet de cursor bij de vorige opmerkingendraad in de notitie en open hem. Loopt door aan het begin.",
  toggleChecklistItem: "Vinkje aan of uit",
  toggleChecklistItemDescription: "Zet het selectievakje bij de cursor aan of uit.",
  jumpToLine: "Ga naar regel",
  jumpToLineDescription:
    "Toon of verberg het veld om naar een regel te springen. Beide editors tellen de schermregels waarin de notitie omloopt, dus lange alinea’s tellen er meerdere. Een heel lange opgemaakte notitie die maar deels is opgemaakt telt in plaats daarvan Markdown-regels. Gaat op het web voor op ‘opnieuw zoeken’ van Firefox.",
  toggleDiagramSource: "Bron van diagram tonen",
  toggleDiagramSourceDescription:
    "Wissel het Mermaid-codeblok onder de cursor tussen voorbeeld en bron. Enter op een geselecteerd voorbeeld opent de bron. Escape in de bron gaat terug naar het voorbeeld.",
  changeCodeBlockLanguage: "Taal van codeblok wijzigen",
  changeCodeBlockLanguageDescription:
    "Open de taalkiezer van het codeblok onder de cursor. Pijltoetsen of een naam typen bewegen door de lijst, Enter kiest een taal en Escape gaat terug naar de code.",
  formatCodeBlock: "Codeblok opmaken",
  formatCodeBlockDescription:
    "Maak het codeblok onder de cursor op in zijn taal. Werkt voor JavaScript, TypeScript, JSON, CSS, HTML, Markdown, YAML en PHP. De cursor blijft in het blok.",
  insertInlineMath: "Formule in de regel invoegen",
  insertInlineMathDescription:
    "Maak van de selectie een formule in de regel, of voeg een lege formule in en open het TeX-veld. Op een geselecteerde formule opent het veld. Enter, Escape of Tab gaan terug naar de tekst.",
  insertMathBlock: "Formuleblok invoegen",
  insertMathBlockDescription:
    "Voeg een formuleblok in met een live KaTeX-voorbeeld, met de selectie als TeX. $$ op een eigen regel typen en Enter drukken doet hetzelfde. Escape gaat terug naar de tekst.",
  goToDocumentStart: "Naar het begin van de notitie",
  goToDocumentStartDescription:
    "Zet de cursor en de weergave aan het begin van de notitie. VS Code scrolt met deze combinatie alleen de weergave. Op macOS doet cmd+pijl-omhoog dit zelf, dus daar is de standaard niet gekoppeld.",
  goToDocumentEnd: "Naar het einde van de notitie",
  goToDocumentEndDescription:
    "Zet de cursor en de weergave aan het einde van de notitie. VS Code scrolt met deze combinatie alleen de weergave. Op macOS doet cmd+pijl-omlaag dit zelf, dus daar is de standaard niet gekoppeld.",
  findInNote: "Zoeken in notitie",
  findInNoteDescription:
    "Toon of verberg het zoekpaneel. Nog een keer drukken sluit het en zet de focus terug op de notitie.",
  findAndReplaceInNote: "Zoeken en vervangen in notitie",
  findAndReplaceInNoteDescription:
    "Open het zoekpaneel met de vervangregel uitgeklapt. Gaat op het web voor op de geschiedenissneltoets van de browser. mod+alt+f is de macOS-standaard van VS Code, omdat cmd+h daar de app verbergt.",
  searchMatchCase: "Hoofdlettergevoelig aan of uit",
  searchWholeWord: "Hele woorden aan of uit",
  searchRegex: "Reguliere expressie aan of uit",
  drawPen: "Pen",
  drawPenDescription: "Vrij tekenen op de huidige breedte.",
  drawHighlighter: "Markeerstift",
  drawHighlighterDescription: "Vrij tekenen met een brede, doorschijnende lijn.",
  drawLine: "Lijn",
  drawLineDescription: "Sleep een rechte lijn. Shift klikt vast op 0, 45 en 90 graden.",
  drawRectangle: "Rechthoek",
  drawRectangleDescription: "Sleep een rechthoek. Shift maakt er een vierkant van.",
  drawEllipse: "Ellips",
  drawEllipseDescription: "Sleep een ellips. Shift maakt er een cirkel van.",
  drawToggleFill: "Vulling van vormen aan of uit",
  drawToggleFillDescription: "Wissel rechthoeken en ellipsen tussen gevuld en alleen een rand.",
  drawEraser: "Gum",
  drawEraserDescription: "Sleep over de inkt om hele elementen te wissen.",
  drawSelect: "Selecteren en verplaatsen",
  drawSelectDescription: "Klik om een element te selecteren, sleep om het te verplaatsen.",
  drawWidthDecrease: "Dunnere lijn",
  drawWidthDecreaseDescription: "Zet de kwast een breedte lager.",
  drawWidthIncrease: "Dikkere lijn",
  drawWidthIncreaseDescription: "Zet de kwast een breedte hoger.",
  drawInkDefault: "Standaardinkt",
  drawInkRed: "Rode inkt",
  drawInkOrange: "Oranje inkt",
  drawInkYellow: "Gele inkt",
  drawInkGreen: "Groene inkt",
  drawInkTeal: "Blauwgroene inkt",
  drawInkBlue: "Blauwe inkt",
  drawInkViolet: "Paarse inkt",
  tabIndexDescription:
    "Activeer het tabblad op deze positie in het paneel met focus. Alt blijft weg van de focus- en zoomtoetsen met mod+cijfer. Browsers houden ctrl+cijfers voor hun eigen tabbladen, dus dit werkt op de desktop en mogelijk niet op het web.",
  journalBracketDescription:
    "De haaktoetsen bewegen door het dagboek: een haak alleen één dag, met shift één week, met alt één maand en met alt+shift één jaar. Maanden en jaren houden de dag van de maand aan, of nemen de laatste dag van een kortere maand. Elke toets zit op het hoofdblok van een 60%-toetsenbord. Geen ervan werkt terwijl de cursor in de notitie staat.",
  goToTab: "Naar tabblad {{position}}",
  showAllNotes: "Alle notities tonen",
  showAllNotesDescription: "Toon elke notitie in de zijbalk in plaats van één ruimte.",
  goToSpace: "Naar ruimte {{position}}",
  goToSpaceDescription: "Toon de ruimte op deze plek in de ruimtekiezer in de zijbalk.",
  goToDestination: "Ga naar {{destination}}",
  goToDestinationDescription: "Ga naar {{destination}}.",
  goToDestinationSequenceDescription:
    "Ga naar {{destination}}. Werkt ook als g, dan t, dan {{position}}.",
  groupGeneral: "Algemeen",
  groupWorkspace: "Werkruimte",
  groupTabs: "Tabbladen",
  groupNavigation: "Navigatie",
  groupJournal: "Dagboek",
  groupCalendar: "Agenda",
  groupMedia: "Media",
  groupEditor: "Editor",
  groupEditorSearch: "Zoeken in de editor",
  groupDrawing: "Tekenen",
  groupSpaces: "Ruimtes",
  groupView: "Weergave",
};
