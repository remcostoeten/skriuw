import type { transfer as english } from "../en/transfer";
import type { Translation } from "../translate";

export const transfer: Translation<typeof english> = {
  exportNoteAsPdf: "Notitie exporteren als PDF (afdrukken)…",
  exportNoteAsHtml: "Notitie exporteren als HTML…",
  exportNoteAsWord: "Notitie exporteren als Word-document…",
  exportYearbookAsPdf: "Dagboekjaarboek exporteren als PDF (afdrukken)…",
  exportYearbookAsHtml: "Dagboekjaarboek exporteren als HTML…",
  publishFolderCommand: "Map publiceren als website…",
  exportNoteAsMarkdownCommand: "Notitie exporteren als Markdown…",
  yearbookHint: "Het jaar van de dagboekdag op het scherm, anders dit jaar",
  exportWorkspaceAsMarkdownCommand: "Werkruimte exporteren als Markdown…",
  importMarkdownFileCommand: "Markdownbestand importeren…",
  importFolderCommand: "Notities uit een map importeren…",
  importProviderCommand: "Export van een andere app of bestanden importeren…",
  exportNoteAsMarkdown: "Notitie exporteren als Markdown",
  exportWorkspaceAsMarkdown: "Werkruimte exporteren als Markdown",
  chooseWebsiteFolder: "Kies waar de websitemap komt",
  exportAsHtml: "Exporteren als HTML",
  exportAsWord: "Exporteren als Word-document",
  importFolder: "Notities uit een map importeren",
  importMarkdownFile: "Markdownbestand importeren",
  importFiles: "Notities uit bestanden of een archief importeren",
  unlockBeforeExport: "Ontgrendel de notitie voordat je hem exporteert.",
  unlockBeforeShare: "Ontgrendel de notitie voordat je hem deelt.",
  unlockBeforePublish: "Ontgrendel de map voordat je hem publiceert.",
  exported: "Geëxporteerd",
  wrote: "{{path}} weggeschreven",
  exportFailed: "Exporteren is mislukt",
  noteExported: "Notitie geëxporteerd",
  wroteTo: "{{file}} weggeschreven naar {{folder}}",
  copiedImagesInto: {
    one: "{{count}} afbeelding naar images/ gekopieerd",
    other: "{{count}} afbeeldingen naar images/ gekopieerd",
  },
  noteExportFailed: "De notitie exporteren is mislukt",
  workspaceExported: "Werkruimte geëxporteerd",
  noteCount: { one: "{{count}} notitie", other: "{{count}} notities" },
  folderCount: { one: "{{count}} map", other: "{{count}} mappen" },
  wroteNotesAndFolders: "{{notes}} en {{folders}} weggeschreven naar {{folder}}",
  copiedImages: {
    one: "{{count}} afbeelding gekopieerd",
    other: "{{count}} afbeeldingen gekopieerd",
  },
  workspaceExportFailed: "De werkruimte exporteren is mislukt",
  websiteCreated: "Website gemaakt",
  wroteNotePages: {
    one: "{{count}} notitiepagina weggeschreven naar {{folder}}",
    other: "{{count}} notitiepagina's weggeschreven naar {{folder}}",
  },
  leftOutLocked: {
    one: "{{count}} vergrendeld item weggelaten",
    other: "{{count}} vergrendelde items weggelaten",
  },
  uploadFolder: "Upload de map naar een statische host om hem te publiceren.",
  websiteExportFailed: "De website exporteren is mislukt",
  nothingToExport: "Voor {{year}} is er niets om te exporteren.",
  lockedEntriesLeftOut: {
    one: "{{count}} vergrendelde dag is weggelaten.",
    other: "{{count}} vergrendelde dagen zijn weggelaten.",
  },
  yearbookFailed: "Het jaarboek exporteren is mislukt",
  importCancelled: "Importeren geannuleerd",
  nothingChanged: "Er is niets gewijzigd.",
  importFailed: "Importeren is mislukt",
  notReadableAsText: "{{path}} kon niet als tekst worden gelezen",
  untitled: "Zonder titel",
  updateFromFileFailed: "Kon de notitie niet bijwerken vanuit {{path}}",
  openFailed: "Kon {{path}} niet openen",
  unsupportedKind: "Skriuw kan dit soort bestand niet openen",
  selectedFiles: {
    one: "{{count}} geselecteerd bestand",
    other: "{{count}} geselecteerde bestanden",
  },
  nothingToImport: "Niets om te importeren",
  noImportableNotes: "Geen notities om te importeren gevonden in {{source}}",
  workspaceRoot: "Hoofdniveau van de werkruimte",
  importComplete: "Importeren voltooid ({{source}})",
  newNoteCount: { one: "{{count}} nieuwe notitie", other: "{{count}} nieuwe notities" },
  importSummary:
    "{{notes}} geïmporteerd, {{updated}} bijgewerkt, {{skipped}} overgeslagen en {{folders}} gemaakt uit {{source}}",
  importedImages: {
    one: "{{count}} afbeelding geïmporteerd",
    other: "{{count}} afbeeldingen geïmporteerd",
  },
  skippedUnreadableImages: {
    one: "{{count}} onleesbare afbeelding overgeslagen",
    other: "{{count}} onleesbare afbeeldingen overgeslagen",
  },
  downloadedRemoteImages: {
    one: "{{count}} externe afbeelding gedownload",
    other: "{{count}} externe afbeeldingen gedownload",
  },
  remoteDownloadFailed: {
    one: "Kon {{count}} externe afbeelding niet downloaden",
    other: "Kon {{count}} externe afbeeldingen niet downloaden",
  },
  blockedRemoteImages: {
    one: "{{count}} externe afbeelding geblokkeerd",
    other: "{{count}} externe afbeeldingen geblokkeerd",
  },
  keptWikiLinks: {
    one: "{{count}} dubbelzinnige of niet gevonden wikilink als brontekst bewaard",
    other: "{{count}} dubbelzinnige of niet gevonden wikilinks als brontekst bewaard",
  },
  preservedRawNotes: {
    one: "{{count}} notitie met niet-ondersteunde Markdown in de bronweergave bewaard",
    other: "{{count}} notities met niet-ondersteunde Markdown in de bronweergave bewaard",
  },
  createdTags: { one: "{{count}} tag gemaakt", other: "{{count}} tags gemaakt" },
  addedJournalDays: {
    one: "{{count}} dag aan het dagboek toegevoegd",
    other: "{{count}} dagen aan het dagboek toegevoegd",
  },
  keptJournalConflicts: {
    one: "{{count}} dagboekdag als notitie bewaard omdat het dagboek die datum al heeft",
    other: "{{count}} dagboekdagen als notities bewaard omdat het dagboek die datums al heeft",
  },
  pinnedNotes: { one: "{{count}} notitie vastgemaakt", other: "{{count}} notities vastgemaakt" },
  recordedSource: {
    one: "Importbron vastgelegd bij {{count}} nieuwe notitie",
    other: "Importbron vastgelegd bij {{count}} nieuwe notities",
  },
  skippedTagsOnRaw: {
    one: "Tags overgeslagen bij {{count}} notitie in de bronweergave",
    other: "Tags overgeslagen bij {{count}} notities in de bronweergave",
  },
  storedTagsAsProperty: {
    one: "Tags als eigenschap bewaard bij {{count}} notitie in de bronweergave",
    other: "Tags als eigenschap bewaard bij {{count}} notities in de bronweergave",
  },
  skippedInvalidTags: {
    one: "{{count}} ongeldige of te lange tag overgeslagen",
    other: "{{count}} ongeldige of te lange tags overgeslagen",
  },
  skippedUnreadableFiles: {
    one: "{{count}} onleesbaar bestand overgeslagen",
    other: "{{count}} onleesbare bestanden overgeslagen",
  },
  skippedAttachment: "Niet-ondersteunde bijlage {{path}} overgeslagen",
  duplicateTitlesReview: {
    one: "Controleer {{count}} dubbele titel",
    other: "Controleer {{count}} dubbele titels",
  },
  wikiLinksStaySource: {
    one: "{{count}} dubbelzinnige of niet gevonden wikilink blijft brontekst",
    other: "{{count}} dubbelzinnige of niet gevonden wikilinks blijven brontekst",
  },
  remoteStayBlocked: {
    one: "{{count}} externe afbeelding blijft geblokkeerd",
    other: "{{count}} externe afbeeldingen blijven geblokkeerd",
  },
  keptInRawMode: {
    one: "{{count}} notitie blijft in de bronweergave",
    other: "{{count}} notities blijven in de bronweergave",
  },
  daysToJournal: {
    one: "{{count}} dag gaat naar het dagboek",
    other: "{{count}} dagen gaan naar het dagboek",
  },
  journalDaysStayNotes: {
    one: "{{count}} dagboekdag blijft een notitie omdat het dagboek die datum al heeft",
    other: "{{count}} dagboekdagen blijven notities omdat het dagboek die datums al heeft",
  },
  previousWillUpdate: {
    one: "{{count}} eerder geïmporteerde notitie wordt bijgewerkt",
    other: "{{count}} eerder geïmporteerde notities worden bijgewerkt",
  },
  previousWillSkip: {
    one: "{{count}} eerder geïmporteerde notitie wordt overgeslagen",
    other: "{{count}} eerder geïmporteerde notities worden overgeslagen",
  },
  unreadableImagesWillSkip: {
    one: "{{count}} onleesbare afbeelding wordt overgeslagen",
    other: "{{count}} onleesbare afbeeldingen worden overgeslagen",
  },
  tagsCannotAttach: {
    one: "Tags kunnen niet aan {{count}} notitie in de bronweergave worden gekoppeld",
    other: "Tags kunnen niet aan {{count}} notities in de bronweergave worden gekoppeld",
  },
  tagsAsProperty: {
    one: "Bij {{count}} notitie in de bronweergave komen tags in een eigenschap Tags",
    other: "Bij {{count}} notities in de bronweergave komen tags in een eigenschap Tags",
  },
  invalidTagsWillSkip: {
    one: "{{count}} ongeldige of te lange tag wordt overgeslagen",
    other: "{{count}} ongeldige of te lange tags worden overgeslagen",
  },
  unreadableFilesWillSkip: {
    one: "{{count}} onleesbaar bestand wordt overgeslagen",
    other: "{{count}} onleesbare bestanden worden overgeslagen",
  },
  attachmentWillSkip: "{{path}}: niet-ondersteunde bijlage wordt overgeslagen",
  conflictTitle: "Bestand en notitie zijn allebei gewijzigd",
  conflictDetail:
    "De notitie {{title}} en het bestand waaruit hij is geopend zijn allebei bewerkt sinds ze voor het laatst gelijk waren.",
  conflictChoices:
    "Bestand gebruiken vervangt de inhoud van de notitie door het bestand. Beide bewaren opent het bestand als nieuwe notitie en laat deze zoals hij is.",
  keepNote: "Notitie bewaren",
  keepBoth: "Beide bewaren",
  useFile: "Bestand gebruiken",
  previewTitle: "Import bekijken",
  format: "Indeling",
  detectedSource: "{{source}} - herkend",
  destination: "Bestemming",
  reimport: "Opnieuw importeren",
  skipPrevious: "Eerdere imports overslaan",
  updatePrevious: "Eerdere imports bijwerken",
  createCopies: "Kopieën maken",
  organize: "Ordenen",
  placeInFolder: 'Alles in een map "{{source}}" zetten',
  groupByYear: "Notities in mappen per aanmaakjaar zetten",
  origin: "Herkomst",
  recordSourceOn: {
    one: "De importbron als eigenschap vastleggen bij {{count}} nieuwe notitie",
    other: "De importbron als eigenschap vastleggen bij {{count}} nieuwe notities",
  },
  source: "Bron",
  statNotes: "Notities",
  statFolders: "Mappen",
  statImages: "Afbeeldingen",
  statTags: "Tags",
  statProperties: "Eigenschappen",
  review: "Controleren",
  noWarnings: "Geen waarschuwingen.",
  previewNote:
    "Dit voorbeeld houdt rekening met je keuzes voor bestemming en opnieuw importeren. Wijzigingen in de werkruimte en importgegevens worden samen opgeslagen.",
  importNotes: { one: "{{count}} notitie importeren", other: "{{count}} notities importeren" },
  phaseReading: "Export lezen",
  phasePlanning: "Import voorbereiden",
  phaseImages: "Afbeeldingen importeren",
  phaseSaving: "Wijzigingen opslaan",
  inProgress: "Bezig met importeren",
  finishing: "Afronden…",
  downloadRemoteTitle: "Externe afbeeldingen downloaden?",
  linksRemoteImages: {
    one: "Deze import verwijst naar {{count}} afbeelding op het web, zoals README-badges. Skriuw kan hem nu downloaden en een kopie in je werkruimte bewaren. Notities laden bij het openen nooit afbeeldingen van het web.",
    other:
      "Deze import verwijst naar {{count}} afbeeldingen op het web, zoals README-badges. Skriuw kan ze nu downloaden en een kopie in je werkruimte bewaren. Notities laden bij het openen nooit afbeeldingen van het web.",
  },
  imagesToDownload: "Te downloaden afbeeldingen",
  choiceSaved:
    "Je keuze wordt onthouden voor volgende imports. Wijzig hem in Instellingen, Gegevens.",
  keepBlocked: "Geblokkeerd houden",
  downloadImages: "Afbeeldingen downloaden",
  bearMalformed:
    "De Bear-metadata klopt niet, maar de inhoud van de notitie wordt wel geïmporteerd",
  bearTrashed: {
    one: "{{count}} weggegooide Bear-notitie overgeslagen",
    other: "{{count}} weggegooide Bear-notities overgeslagen",
  },
  bearEncrypted: {
    one: "{{count}} versleutelde Bear-notitie overgeslagen",
    other: "{{count}} versleutelde Bear-notities overgeslagen",
  },
  dayOneMissingPhotos: "Foto's die niet bij de export stonden zijn overgeslagen",
  dayOneOtherMedia: "Video's, opnames en pdf's kunnen niet worden geïmporteerd en zijn weggelaten",
  dayOneUndated: "Items zonder leesbare datum zijn overgeslagen",
  evernoteNoNotes: "Geen notities gevonden in deze Evernote-export",
  evernoteAttachments: {
    one: '{{count}} bijlage is vervangen door "(attachment)", omdat uit Evernote alleen afbeeldingen worden geïmporteerd',
    other:
      '{{count}} bijlagen zijn vervangen door "(attachment)", omdat uit Evernote alleen afbeeldingen worden geïmporteerd',
  },
  evernoteEncrypted: {
    one: "{{count}} versleuteld blok kon niet worden geïmporteerd",
    other: "{{count}} versleutelde blokken konden niet worden geïmporteerd",
  },
  joplinDeleted: {
    one: "{{count}} verwijderde Joplin-notitie overgeslagen",
    other: "{{count}} verwijderde Joplin-notities overgeslagen",
  },
  joplinMissing: {
    one: "{{count}} Joplin-bijlage had geen leesbaar bestand in resources/ en is tekst geworden",
    other:
      "{{count}} Joplin-bijlagen hadden geen leesbaar bestand in resources/ en zijn tekst geworden",
  },
  keepTrashed: {
    one: "{{count}} weggegooide Keep-notitie overgeslagen",
    other: "{{count}} weggegooide Keep-notities overgeslagen",
  },
  keepMissing: {
    one: "{{count}} Keep-bijlage stond niet bij de export en is overgeslagen",
    other: "{{count}} Keep-bijlagen stonden niet bij de export en zijn overgeslagen",
  },
  logseqBlockReferences: "Blokverwijzingen blijven als tekst ((id)) staan",
  logseqQueries: "Query's blijven tekst omdat Skriuw ze niet kan uitvoeren",
  notionMalformedCsv: "De database-CSV klopt niet en is overgeslagen",
  notionSourceLinks: {
    one: "{{count}} bronlink naar geïmporteerde CSV-bestanden van Notion-databases behouden",
    other: "{{count}} bronlinks naar geïmporteerde CSV-bestanden van Notion-databases behouden",
  },
  obsidianComplexFields: {
    one: "{{count}} frontmatter-veld overgeslagen dat te ingewikkeld is voor eigenschappen",
    other: "{{count}} frontmatter-velden overgeslagen die te ingewikkeld zijn voor eigenschappen",
  },
  obsidianUnresolvedImages: {
    one: "{{count}} ingesloten afbeelding paste bij geen bestand in de vault en bleef tekst",
    other: "{{count}} ingesloten afbeeldingen pasten bij geen bestand in de vault en bleven tekst",
  },
  obsidianAmbiguousImages: {
    one: "{{count}} ingesloten afbeelding paste bij meerdere bestanden in de vault en bleef tekst",
    other:
      "{{count}} ingesloten afbeeldingen pasten bij meerdere bestanden in de vault en bleven tekst",
  },
  obsidianNoteEmbeds: {
    one: "{{count}} ingesloten notitie omgezet naar een gewone link",
    other: "{{count}} ingesloten notities omgezet naar gewone links",
  },
  oneNoteSkippedPage: "Een webpagina overgeslagen die niet door OneNote is gemaakt",
  oneNotePictures: {
    one: '{{count}} afbeelding kon niet worden gelezen en is vervangen door "(attachment)"',
    other:
      '{{count}} afbeeldingen konden niet worden gelezen en zijn vervangen door "(attachment)"',
  },
  simplenoteUnparsed: "notes.json kon niet als Simplenote-export worden gelezen",
  simplenoteTrashed: {
    one: "{{count}} weggegooide Simplenote-notitie overgeslagen",
    other: "{{count}} weggegooide Simplenote-notities overgeslagen",
  },
  standardTrashed: {
    one: "{{count}} weggegooide Standard Notes-notitie overgeslagen",
    other: "{{count}} weggegooide Standard Notes-notities overgeslagen",
  },
  standardEncrypted: {
    one: "{{count}} versleuteld item overgeslagen. Exporteer een ontsleutelde back-up om het te importeren.",
    other:
      "{{count}} versleutelde items overgeslagen. Exporteer een ontsleutelde back-up om ze te importeren.",
  },
};
