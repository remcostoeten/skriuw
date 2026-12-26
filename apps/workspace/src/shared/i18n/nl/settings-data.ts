import type { settingsData as english } from "../en/settings-data";
import type { Translation } from "../translate";

export const settingsData: Translation<typeof english> = {
  importsStoragePortableArchivesBackupsAnd:
    "Import, opslag, draagbare archieven, back-ups en herstel voor deze werkruimte.",
  storedDurablyInThisBrowsersPrivate:
    "Duurzaam opgeslagen in de privé-siteopslag (OPFS) van deze browser op dit apparaat. Als je de sitegegevens wist, is het weg, dus bewaar een recent archief buiten de browser.",
  addsSkriuwToYourHomeScreen:
    "Zet Skriuw met een eigen venster op je startscherm of in je applijst en vraagt de browser deze opslag te bewaren.",
  showInFileManager: "Tonen in bestandsbeheer",
  copiesTheDatabaseImagesHistoryAnd:
    "Kopieert de database, afbeeldingen, geschiedenis en back-ups naar een nieuwe map en start de app daar opnieuw.",
  importExport: "Importeren en exporteren",
  importNotesFromAFolder: "Notities uit een map importeren",
  markdownTextObsidianVaultsExtractedNotion:
    "Markdown, tekst, Obsidian-kluizen, uitgepakte Notion-exports of TextBundles. Je ziet een voorbeeld voordat er iets verandert.",
  importAProviderExport: "Een export van een andere app importeren",
  zipEvernoteEnexJoplinGoogleKeep:
    "ZIP, Evernote ENEX, OneNote MHT, Joplin, Google Keep, Standard Notes, Bear .bear2bk, Simplenote JSON, Notion CSV, Markdown of tekstbestanden. Je ziet een voorbeeld voordat er iets verandert.",
  remoteImagesInImports: "Online afbeeldingen bij import",
  imagesThatMarkdownLinksFromThe:
    "Afbeeldingen die Markdown van het web laadt, zoals badges in een README. Downloaden haalt elk bestand één keer op tijdens de import en bewaart het in de werkruimte. Notities laden ze nooit van het web als je ze opent.",
  backupsRecovery: "Back-ups en herstel",
  verifiedScheduledBackupsRunInThe:
    "Geverifieerde geplande back-ups draaien in de desktop-app. In de browser is een geëxporteerd archief de back-up: download er regelmatig een en bewaar het buiten deze browser.",
  theDesktopAppTakesAVerified:
    "De desktop-app maakt elke zes uur een geverifieerde back-up zolang hij draait.",
  replaceWorkspaceFromArchive: "Werkruimte vervangen door een archief",
  replacesEveryNoteInThisWorkspace:
    "Vervangt elke notitie in deze werkruimte door de inhoud van een eerder geëxporteerd archiefbestand.",
  clearAllData: "Alle gegevens wissen",
  couldNotClearAllData: "Kon niet alle gegevens wissen: ",
  clearAllData2: "Alle gegevens wissen…",
  backupsCouldNotBeListed: "De back-ups konden niet worden opgehaald.",
  noBackupsYetUseBackUp:
    "Nog geen back-ups. Gebruik “Nu back-up maken” of wacht op de volgende geplande back-up.",
  keptAfterRestores: "Bewaard na herstel",
  wasCancelledNothingChanged: " is geannuleerd. Er is niets veranderd.",
  backupNotDueYetNextScheduled: "Nog geen back-up nodig. Volgende geplande back-up",
  backUpAnyway: "Toch back-up maken",
  noNotesWithoutContentPinnedLocked:
    "Geen notities zonder inhoud. Vastgezette, vergrendelde en dagboeknotities blijven altijd staan.",
  importingReplacesEveryNoteFolderAnd:
    "Importeren vervangt elke notitie, map en instelling in deze werkruimte door de inhoud van het archief. Eerst wordt een veiligheidsback-up van de huidige database gemaakt.",
  moveWorkspaceStorage: "Opslag van de werkruimte verplaatsen",
  moveAndRestart: "Verplaatsen en herstarten",
  storagePathLookupRejected: "opzoeken van het opslagpad is geweigerd",
  chooseAWorkspaceArchive: "Kies een werkruimtearchief",
  archivePickRejected: "kiezen van het archief is geweigerd",
  chooseANewStorageFolder: "Kies een nieuwe opslagmap",
  storageFolderPickRejected: "kiezen van de opslagmap is geweigerd",
  dataAndRecovery: "Gegevens en herstel",
  revealStorageRejected: "tonen van de opslag is geweigerd",
  downloadsAPortableJsonArchiveOf: "Downloadt een draagbaar JSON-archief van deze werkruimte.",
  writesAPortableJsonArchiveInto:
    "Schrijft een draagbaar JSON-archief in de exportmap naast de database.",
  backUpNow: "Nu back-up maken",
  aSafetyCopyOfTheCurrent:
    " Eerst wordt een veiligheidskopie van de huidige werkruimte gedownload.",
  thisCannotBeUndoneExportAnything:
    "Dit kun je niet terugdraaien. Exporteer eerst wat je wilt bewaren.",
  movedDescribedToTrash: "{{description}} naar de prullenbak verplaatst",
  emptyNotes: "Lege notities",
  movesToTrash:
    "Verplaatst {{description}} naar de prullenbak. Vastgezette, vergrendelde en dagboeknotities blijven staan.",
  cleanUp: "Opruimen",
  searchImageText: "Tekst in afbeeldingen doorzoeken",
  searchImageTextDetail:
    "Vindt notities op de woorden in hun schermafbeeldingen en foto's. Afbeeldingen worden op deze computer gelezen, na eenmalig een model van 12 MB te downloaden. Alleen Latijns schrift. Vergrendelde notities worden overgeslagen.",
  turningOff: "Uitzetten…",
  downloading: "Downloaden…",
  turnOff: "Uitzetten",
  turnOn: "Aanzetten",
  oneImageLeft: "Nog 1 afbeelding te lezen.",
  imagesLeft: "Nog {{pending}} afbeeldingen te lezen.",
  exportReport:
    "{{nodes}} item(s), {{documents}} document(en) en {{images}} afbeelding(en) geëxporteerd naar {{fileName}}.",
  importReport:
    "{{nodes}} item(s), {{documents}} document(en) en {{images}} afbeelding(en) geïmporteerd. De vorige werkruimte is bewaard als {{backupName}}.",
  prunedBackups: " {{pruned}} oude back-up(s) opgeruimd.",
  backupWritten: "Back-up {{fileName}} is gemaakt en geverifieerd.{{pruned}}",
  replacedKept: " De vervangen database is bewaard als {{fileName}}.",
  backupRestored: "Back-up teruggezet.{{rollback}}",
  restoreVerifyFailed:
    "Controle van het herstel is mislukt en de vorige werkruimte is behouden.{{failure}}",
  replaceWorkspace: "Werkruimte vervangen",
  relocateBody:
    "De database, afbeeldingen, geschiedenis en back-ups worden naar {{targetDir}} gekopieerd, daarna start de app opnieuw vanaf de nieuwe plek. De huidige map blijft onaangeroerd als reserve.",
  restoreBackup: "Back-up terugzetten",
  restoreBody:
    "Terugzetten vervangt de huidige werkruimtedatabase door {{fileName}}. De vervangen database wordt bewaard als terugvalbestand.",
  exportingArchive: "Archief exporteren…",
  importingArchive: "Archief importeren…",
  backingUp: "Back-up maken…",
  restoringBackup: "Back-up terugzetten…",
  movingWorkspace: "Werkruimte verplaatsen…",
  storage: "Opslag",
  storageKeywords:
    "database sqlite lokaal bestandsbeheer werkruimte pad verplaatsen locatie installeren",
  workspaceDatabase: "Database van de werkruimte",
  installSkriuw: "Skriuw installeren",
  install: "Installeren",
  locating: "Zoeken…",
  moveWorkspace: "Werkruimte verplaatsen",
  changeLocation: "Locatie wijzigen…",
  importKeywords: "importeren exporteren archief markdown obsidian notion evernote aanbieder",
  chooseFolder: "Map kiezen…",
  chooseFile: "Bestand kiezen…",
  exportWorkspace: "Werkruimte exporteren",
  exporting: "Exporteren…",
  exportArchive: "Archief exporteren",
  search: "Zoeken",
  searchKeywords: "ocr afbeelding tekst schermafbeelding foto herkennen zoeken",
  cleanUpKeywords: "lege notities prullenbak",
  backupKeywords: "back-up terugzetten herstel veiligheidskopie",
  scheduledBackups: "Geplande back-ups",
  dangerZone: "Gevarenzone",
  dangerKeywords: "vervangen archief wissen verwijderen alle gegevens resetten",
  chooseArchive: "Archief kiezen…",
  replaceEllipsis: "Vervangen…",
  deleteEverything: "Alles verwijderen",
  retry: "Opnieuw",
  loadingBackups: "Back-ups laden…",
  retainedBackups: "Bewaarde back-ups",
  unverified: " · niet geverifieerd",
  restoreEllipsis: "Terugzetten…",
  showFewer: "Minder tonen",
  rollbackDatabases: "Terugvaldatabases",
  cancelling: "Annuleren…",
  clearDetailBrowser:
    "Verwijdert notities, instellingen en de SQLite- en mediaopslag van de browser voorgoed van dit apparaat en herlaadt daarna met een nieuwe werkruimte. Je wordt ook afgemeld.",
  clearDetailDesktop:
    "Verwijdert notities, instellingen, SQLite-gegevens, Markdown-geschiedenis, media, back-ups en gemaakte exports voorgoed van dit apparaat en start daarna opnieuw met een nieuwe werkruimte. Je wordt ook afgemeld.",
  showMoreBackups: { one: "Nog {{count}} back-up tonen", other: "Nog {{count}} back-ups tonen" },
  unnamedBackup: "zonder naam",
};
