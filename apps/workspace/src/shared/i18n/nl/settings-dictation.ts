import type { settingsDictation as english } from "../en/settings-dictation";
import type { Translation } from "../translate";

export const settingsDictation: Translation<typeof english> = {
  speakIntoANoteAndChoose: "Spreek een notitie in en kies hoe de tekst eruit komt.",
  megabytes: "{{size}} MB",
  modelOption: "{{label}} · op dit apparaat{{downloaded}}",
  notDownloadedSuffix: ", niet gedownload",
  preferences: "Dicteervoorkeuren",
  dictation: "Dicteren",
  dictationHint:
    "Druk op Ctrl+K en zoek op dictate, voice of speech, of typ /dictate in een notitie.",
  dictationKeywords:
    "spraak dicteren microfoon praten opnemen transcriberen whisper parakeet prompt todo voice dictation",
  transcriptionModel: "Transcriptiemodel",
  transcriptionModelDetail: "Zet je opname om in tekst.",
  loadingModels: "Modellen laden…",
  outputStyle: "Uitvoerstijl",
  outputStyleNeedsAi:
    "Zet AI aan om andere stijlen dan ruw te gebruiken. Tot die tijd voegt dicteren het ruwe transcript in.",
  styles: "Stijlen",
  stylesHint:
    "De stijlen in de dicteerbalk, in deze volgorde. Het nummer ervoor is de toets tijdens het dicteren. Wat een stijl doet pas je aan in de promptbibliotheek.",
  stylesKeywords:
    "stijlen uitvoerstijl formaat volgorde verbergen tonen eigen prompt toevoegen verwijderen todo spelling opgeschoond gestructureerd",
  moveUp: "{{label}} omhoog",
  moveDown: "{{label}} omlaag",
  remove: "Verwijderen",
  showStyle: "{{label}} tonen",
  addStyle: "Stijl toevoegen",
  addStyleDetail:
    "Maak van een van je eigen prompts een stijl. Het transcript wordt als te bewerken tekst meegestuurd.",
  addStyleNeedsPrompt:
    "Schrijf eerst een eigen prompt in de promptbibliotheek en voeg hem daarna hier toe.",
  prompt: "Prompt",
  add: "Toevoegen",
  openPrompts: "Prompts openen",
  onDeviceModels: "Modellen op dit apparaat",
  onDeviceHint:
    "Download een model één keer om gratis en offline te transcriberen. De opname verlaat deze computer niet.",
  modelKeywords:
    "downloaden installeren verwijderen offline lokaal whisper parakeet model grootte schijf",
  startingDownload: "Download starten…",
  downloadingBytes: "{{completed}} van {{total}} downloaden",
  downloaded: "Gedownload",
  notDownloaded: "Niet gedownload",
  download: "Downloaden",
};
