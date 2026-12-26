import type { settingsAbout as english } from "../en/settings-about";
import type { Translation } from "../translate";

export const settingsAbout: Translation<typeof english> = {
  versionDetailsUpdatesAndWhereTo: "Versiegegevens, updates en waar je hulp vindt.",
  browseTheCodeAndOpenPull: "Bekijk de code en open pull requests.",
  seeWhatChangedInEachRelease: "Bekijk wat er per versie is veranderd.",
  reportAnIssue: "Een probleem melden",
  fileABugOrRequestA: "Meld een bug of vraag een functie aan.",
  updatesComeWithTheDesktopApp: "Updates installeer je via de desktop-app.",
  checkAgainBeforeInstalling: "Zoek opnieuw naar updates voordat je installeert.",
  installAndRestart: "Installeren en herstarten",
  updateThroughPackageManager:
    "Deze installatie kan zichzelf niet vervangen. Werk Skriuw bij via je pakketbeheerder of download de nieuwe versie.",
  youreOnTheLatestVersion: "Je hebt de nieuwste versie.",
  checkForUpdates: "Zoeken naar updates",
  openExternalUrlRejected: "openen van de externe url is geweigerd",
  sourceRepository: "Broncode",
  changelog: "Wijzigingen",
  downloadingVersion: "Versie {{version}} downloaden…",
  downloadingVersionPercent: "Versie {{version}} downloaden… {{percentage}}%",
  versionNotInstalled: "Versie {{version}} kon niet worden geïnstalleerd: {{message}}",
  checking: "Controleren…",
  installing: "Installeren…",
  about: "Over",
  version: "Versie",
  versionKeywords: "build update release wijzigingen versie",
  reading: "Lezen…",
  versionNumber: "Versie {{version}}",
  links: "Links",
  linksKeywords: "repository broncode github probleem melden bug feedback licentie hulp",
  open: "Openen",
};
