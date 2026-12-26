import type { settingsLock as english } from "../en/settings-lock";
import type { Translation } from "../translate";

export const settingsLock: Translation<typeof english> = {
  lockSingleNotesOrWholeFolders:
    "Vergrendel losse notities of hele mappen met één pincode of wachtwoordzin. Vergrendelde inhoud is versleuteld op schijf en blijft buiten zoeken, links, taken en geschiedenis tot je ontgrendelt.",
  setUpLock: "Vergrendeling instellen…",
  lockAgainAutomatically: "Automatisch opnieuw vergrendelen",
  afterThisLongWithoutTypingClicking:
    "Na zo lang niet typen, klikken of scrollen gaan vergrendelde notities weer dicht.",
  lockWhenTheWindowLosesFocus: "Vergrendelen als het venster de focus verliest",
  closesLockedNotesTheMomentYou:
    "Sluit vergrendelde notities zodra je naar een andere app of tab gaat.",
  removeTheLock: "De vergrendeling verwijderen",
  unlocksEveryLockedNoteForGood: "Ontgrendelt elke vergrendelde notitie voorgoed en vergeet de ",
  andRecoveryCode: " en herstelcode.",
  noLockSetUpLockA:
    "Geen vergrendeling ingesteld. Vergrendel een notitie via het contextmenu of stel het hier in.",
  text1LockedNote: "1 vergrendelde notitie",
  privacyAndLockPreferences: "Voorkeuren voor privacy en vergrendeling",
  notSetUp: "Niet ingesteld",
  everyLockedNoteBecomesReadableAgain:
    "Elke vergrendelde notitie wordt weer leesbaar op elk apparaat.",
  removingTheLock: "Vergrendeling verwijderen",
  lockedNotes: "{{count}} vergrendelde notities",
  unlockedForSession: "{{notes}}. Ontgrendeld voor deze sessie.",
  lockedUntilSecret: "{{notes}}. Vergrendeld tot je je geheim invoert.",
  actionFailed: "{{action}} is mislukt. {{error}}",
  noteLock: "Notitievergrendeling",
  noteLockKeywords: "pincode wachtwoordzin instellen wijzigen ontgrendelen vergrendelen",
  hintPrefix: "Hint: ",
  unlockEllipsis: "Ontgrendelen…",
  locking: "Vergrendelen",
  lockNow: "Nu vergrendelen",
  changePrefix: "Wijzig je ",
  relocking: "Opnieuw vergrendelen",
  relockKeywords: "automatisch vergrendelen",
  autoLockDelay: "Wachttijd voor automatisch vergrendelen",
  remove: "Verwijderen",
  removing: "Verwijderen…",
  removeLock: "Vergrendeling verwijderen",
  removeLockEllipsis: "Vergrendeling verwijderen…",
  lockRemoved: "Vergrendeling verwijderd",
  pin: "pincode",
  passphrase: "wachtwoordzin",
  pinLock: "Pincodevergrendeling",
  passphraseLock: "Wachtwoordzinvergrendeling",
  autoLockNever: "Nooit",
  autoLockOne: "Na 1 minuut",
  autoLockFive: "Na 5 minuten",
  autoLockFifteen: "Na 15 minuten",
  autoLockThirty: "Na 30 minuten",
};
