import type { settingsAppearance as english } from "../en/settings-appearance";
import type { Translation } from "../translate";

export const settingsAppearance: Translation<typeof english> = {
  chooseHowTheWorkspaceLooksAnd: "Kies hoe de werkruimte eruitziet en werkt.",
  appliedAcrossTheWorkspace: "Geldt voor de hele werkruimte.",
  useTighterSpacingInTheNotes: "Minder ruimte tussen regels in de notitieboom.",
  showTreeGuides: "Boomlijnen tonen",
  drawIndentGuidesForNestedNotes: "Teken inspringlijnen bij geneste notities en mappen.",
  howMuchSpaceEachResultIn: "Hoeveel ruimte elk resultaat in het opdrachtenpalet krijgt.",
  playABriefAnimationWhenThe:
    "Speel een korte animatie af als de muis op een pictogram in de navigatie- of werkbalk rust.",
  rememberLastNote: "Laatste notitie onthouden",
  returnToTheLastOpenNote: "Ga bij het starten terug naar de laatst geopende notitie.",
  showToastNotifications: "Meldingen tonen",
  showBriefNoticesLikeMovedTo:
    "Toon korte meldingen zoals “Naar prullenbak verplaatst”. De sneltoets voor ongedaan maken blijft werken als ze verborgen zijn.",
  addAiProviderSettingsAndWriting:
    "Voeg instellingen voor AI-aanbieders en schrijfhulpen toe aan de werkruimte. Hiermee wordt niets geïnstalleerd of verbonden.",
  commandPaletteSize: "Grootte van het opdrachtenpalet",
  howTallAndWideTheCommand: "Hoe hoog en breed het opdrachtenpalet opent op grotere schermen.",
  restoresAppearanceEditorAndKeyboardShortcuts:
    "Zet weergave, editor en sneltoetsen terug naar de standaard. Je notities en werkruimtegegevens blijven ongemoeid.",
  turnOffAiFeatures: "AI-functies uitzetten?",
  aiToolsAndSettingsWillDisappear:
    "AI-hulpen en instellingen worden meteen verborgen en lopende verzoeken stoppen.",
  savedProviderKeysHistoryAndPrompts:
    "Opgeslagen sleutels, geschiedenis en prompts blijven op dit apparaat, tenzij je ze apart verwijdert.",
  turnOffAi: "AI uitzetten",
  demoProjects: "Projecten",
  demoResearch: "Onderzoek",
  demoMeetingNotes: "Vergadernotities",
  demoIdeas: "Ideeën",
  quickAddTask: "Snel een taak toevoegen",
  quickAddKeywords: "globale sneltoets hotkey vastleggen taak",
  systemShortcut: "Sneltoets voor het hele systeem",
  systemShortcutDetail:
    "Opent een klein venster voor een nieuwe taak zonder Skriuw naar voren te halen.",
  keys: "Toetsen",
  keysExample: "Bijvoorbeeld CommandOrControl+Alt+T.",
  quickAddKeys: "Toetsen voor snel toevoegen",
  commandLine: "Opdrachtregel",
  commandLineDetail:
    "Voer dit uit via je eigen systeemsneltoets. Zet de titel erachter om het venster over te slaan.",
  generalPreferences: "Algemene voorkeuren",
  theme: "Thema",
  themeKeywords:
    "weergave kleur thema donker licht appearance color midnight paper embers mocha latte catppuccin rose pine dusk dawn gruvbox tokyo night day dark light",
  colorTheme: "Kleurthema",
  sidebar: "Zijbalk",
  compactSidebar: "Compacte zijbalk",
  commandPalette: "Opdrachtenpalet",
  paletteKeywords: "grootte groter groot ruim dichtheid",
  rowDensity: "Regeldichtheid",
  workspace: "Werkruimte",
  workspaceKeywords: "starten meldingen toegankelijkheid animatie aanwijzen",
  animatedIcons: "Geanimeerde pictogrammen",
  optionalFeatures: "Optionele functies",
  aiFeatures: "AI-functies",
  preferences: "Voorkeuren",
  allDefault: "Elke voorkeur staat op de standaard.",
  resetKeywords: "herstellen standaard geavanceerd reset",
  resetPreferences: "Voorkeuren herstellen",
  keepEnabled: "Aan laten",
  indexedNotes: "{{indexed}} van {{total}} notities geïndexeerd",
  indexingProgress: "{{counted}}, bezig",
  semanticSearch: "Zoeken op betekenis",
  semanticKeywords: "embeddings ollama betekenis vergelijkbaar verwant lokaal model",
  searchByMeaning: "Zoeken op betekenis",
  searchByMeaningDetail:
    "Voegt vergelijkbare notities toe aan het opdrachtenpalet. Een lokaal Ollama-model leest je notities op deze computer; vergrendelde notities worden nooit gelezen en er wordt niets verstuurd of gesynchroniseerd.",
  embeddingModel: "Embeddingmodel",
  embeddingModelDetail: "Een Ollama-model dat al geïnstalleerd is, zoals nomic-embed-text.",
  index: "Index",
  rebuild: "Opnieuw opbouwen",
  dark: "Donker",
  light: "Licht",
  variantsOf: "Variant van {{label}}",
  preferencesDiffer: {
    one: "{{count}} voorkeur wijkt af van de standaard.",
    other: "{{count}} voorkeuren wijken af van de standaard.",
  },
  language: "Taal",
  languageDetail:
    "De taal van menu’s en instellingen. Sommige schermen zijn er nog alleen in het Engels.",
  languageSystem: "Systeem",
};
