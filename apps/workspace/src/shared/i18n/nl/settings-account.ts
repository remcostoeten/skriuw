import type { settingsAccount as english } from "../en/settings-account";
import type { Translation } from "../translate";

export const settingsAccount: Translation<typeof english> = {
  encryptThisWorkspace: "Deze werkruimte versleutelen",
  losingItMeansLosingTheCloud:
    "Raak je hem kwijt, dan kun je de cloudkopie niet meer openen. Notities op dit apparaat blijven zoals ze zijn.",
  iWroteItDown: "Ik heb hem opgeschreven",
  enterTheCodeThisWorkspaceShowed:
    "Vul de code in die deze werkruimte toonde toen je versleuteling aanzette.",
  changesMadeBeforeEncryptionWasTurned:
    "Wijzigingen van vóór de versleuteling blijven in de cloud tot het volgende versleutelde controlepunt ze vervangt. Houd dit apparaat online tot de synchronisatie meldt dat alles bij is.",
  signInForCloudCapabilitiesYour:
    "Meld je aan om de cloud van Skriuw te gebruiken, met synchronisatie. Je lokale werkruimte werkt zonder account.",
  notesOnThisDevice: "Notities op dit apparaat",
  exportACopyFirst: "Exporteer eerst een kopie",
  savesTheOpenWorkspaceToAFolder:
    "Bewaart een archief van de nu geopende werkruimte, met afbeeldingen, in een map die je kiest. Andere werkruimtes op dit apparaat zitten er niet bij.",
  downloadsNotesAndSettingsWithout:
    "Downloadt een archief van de notities en instellingen in deze browser. Afbeeldingen en andere bijlagen zitten er niet bij.",
  deleteAccountAndAllData: "Account en alle gegevens verwijderen",
  permanentlyDeletesYourCloudAccountSynced:
    "Verwijdert je cloudaccount, gesynchroniseerde werkruimte, gedeelde notities en alle Skriuw-werkruimtes en herstelbestanden op dit apparaat voorgoed. Dit kun je niet terugdraaien.",
  showTheFaceGeneratedForYour:
    "Toon het gezichtje dat voor je account is gemaakt. Zet uit om je initialen te zien.",
  ItNeverUploadedAndOther: ". Het is nooit geüpload en andere apparaten krijgen het niet.",
  showMyRecoveryCode: "Toon mijn herstelcode",
  theCodeIsShownOnceWithout:
    "De code wordt één keer getoond. Raak je hem kwijt samen met elk apparaat dat de sleutel heeft, dan kan niemand de gesynchroniseerde inhoud terughalen.",
  workspaceRecoveryCode: "Herstelcode van de werkruimte",
  couldNotReadTheActiveWorkspace: "de actieve werkruimte kon niet worden gelezen",
  notSignedIn: "Niet aangemeld",
  useEmailAndPasswordToSign:
    "Gebruik e-mail en wachtwoord om je aan te melden of een account te maken.",
  thisPermanentlyRemovesYourCloudAccount:
    "Dit verwijdert je cloudaccount en de lokale Skriuw-gegevens voorgoed. Exporteer eerst wat je wilt bewaren.",
  itWillNeverReachYourOther: "Deze komt nooit op je andere apparaten.",
  sharedByEveryAccountThatSigns: "Gedeeld door elk account dat zich op dit apparaat aanmeldt.",
  linkedToThisAccountAnotherAccount:
    "Gekoppeld aan dit account. Een ander account dat zich hier aanmeldt opent een eigen werkruimte, en deze notities blijven hier voor jou.",
  notLinkedToAnAccountYet:
    "Nog niet aan een account gekoppeld. Het eerste account dat zich aanmeldt houdt deze notities.",
  linkedToACloudAccountSign:
    "Gekoppeld aan een cloudaccount. Meld je daar weer mee aan om met deze notities verder te werken. Een ander account opent een eigen werkruimte.",
  signedInDevices: "Aangemelde apparaten",
  devicesUnavailable: "Apparaten zijn niet beschikbaar",
  tryAgain: "Opnieuw proberen",
  thisDevice: "{{device}} (dit apparaat)",
  lastUsed: "Laatst gebruikt {{when}}",
  signOut: "Afmelden",
  everyOtherDevice: "Alle andere apparaten",
  everyOtherDeviceDetail:
    "Ze stoppen met synchroniseren tot je je daar opnieuw aanmeldt. Hun notities blijven erop staan.",
  signOutAll: "Alles afmelden",
  signOutAllConfirm: "Alle andere apparaten afmelden?",
  signOutAllEllipsis: "Alles afmelden…",
  endToEnd: "End-to-endversleuteling",
  encryptionKeywords: "versleuteling end-to-end herstelcode sleutel encryption",
  encrypted: "Versleuteld",
  notEncrypted: "Niet versleuteld",
  keyPrefix: "Sleutel ",
  encrypting: "Versleutelen…",
  recoveryCode: "Herstelcode",
  unlocking: "Ontgrendelen…",
  unlock: "Ontgrendelen",
  saveCopyBeforeDelete: "Bewaar een kopie voor het verwijderen",
  downloadedFile: "{{fileName}} gedownload.",
  savedFile: "{{fileName}} opgeslagen in {{targetDir}}.",
  exporting: "Exporteren…",
  export: "Exporteren…",
  account: "Account",
  skriuwCloud: "Skriuw-cloud",
  cloudKeywords: "aanmelden registreren e-mail wachtwoord sessie synchroniseren",
  checking: "Controleren…",
  signIn: "Aanmelden",
  workspaceStatus: "Werkruimte ",
  workspaceSync: "Werkruimtesynchronisatie",
  retrying: "Opnieuw proberen…",
  retrySync: "Synchronisatie opnieuw proberen",
  deleteAccount: "Account verwijderen",
  deleting: "Verwijderen…",
  deleteEllipsis: "Verwijderen…",
  publicLinks: "Openbare links",
  oneSharedNote: "1 gedeelde notitie",
  sharedNotes: "{{count}} gedeelde notities",
  removeLinksDetail:
    "Als je alle links verwijdert, verdwijnen de gepubliceerde tekst en afbeeldingen.",
  removing: "Verwijderen…",
  removeAllLinks: "Alle links verwijderen",
  linksStop: "Elke openbare link stopt met werken.",
  removeAllEllipsis: "Alles verwijderen…",
  avatar: "Avatar",
  facehashAvatar: "Facehash-avatar",
  waitingForUpdate: "Wacht op een update",
  blockedChanges: "Geblokkeerde wijzigingen",
  discardedChanges: "Weggegooide wijzigingen",
  discardedPrefix: "Weggegooid ",
  blockedSuffix: " Geblokkeerd ",
  retry: "Opnieuw",
  discardChange: "Wijziging weggooien",
  discardEllipsis: "Weggooien…",
  syncConnecting:
    "Verbinding maken met je cloudwerkruimte. Zolang je aangemeld bent probeert de synchronisatie het vanzelf opnieuw.",
  syncConnectingDevice: "Dit apparaat verbinden…",
  syncUpToDate: "Bijgewerkt met je cloudwerkruimte.",
  syncPending: "Lokale wijzigingen wachten op uploaden.",
  syncOffline:
    "Offline. Wijzigingen blijven op dit apparaat en de synchronisatie probeert het vanzelf opnieuw.",
  syncSessionEnded: "Je cloudsessie is verlopen. Meld je opnieuw aan om weer te verbinden.",
  syncSignInReconnect: "Meld je opnieuw aan om dit apparaat weer te verbinden.",
  syncRebuilding: "Dit apparaat opnieuw opbouwen vanuit je cloudwerkruimte…",
  syncUnavailable:
    "De cloud is tijdelijk niet bereikbaar. De synchronisatie probeert het vanzelf opnieuw.",
  summaryNotConnected: "Synchronisatie niet verbonden",
  summaryConnecting: "Verbinden…",
  summarySynced: "Alles gesynchroniseerd",
  summaryUploading: "Wijzigingen uploaden…",
  summaryOffline: "Offline, wijzigingen blijven lokaal",
  summarySignIn: "Meld je opnieuw aan om te synchroniseren",
  summaryRebuilding: "Opnieuw opbouwen vanuit de cloud…",
  summaryUnavailable: "Cloud niet bereikbaar, opnieuw proberen…",
  summaryBlocked: "Synchronisatie gestopt, wijzigingen geblokkeerd",
  progressHydrating: "Dit apparaat inrichten vanuit je cloudwerkruimte",
  progressDownloading: "Wijzigingen downloaden",
  progressUploading: "Wijzigingen uploaden",
  progressBytes: "{{transferred}} van {{expected}}",
  progressChunks: "{{transferred}} van {{expected}} delen",
  opCreateTag: "Tag maken",
  opRenameTag: "Tag hernoemen",
  opRecolorTag: "Tagkleur wijzigen",
  opDeleteTag: "Tag verwijderen",
  opCreatePerson: "Persoon maken",
  opRenamePerson: "Persoon hernoemen",
  opRecolorPerson: "Kleur van persoon wijzigen",
  opDeletePerson: "Persoon verwijderen",
  opCreateFolder: "Map maken",
  opCreateNote: "Notitie maken",
  opRename: "Hernoemen",
  opCover: "Omslag van notitie wijzigen",
  opCoverGradient: "Verloop van omslag wijzigen",
  opCoverLayout: "Indeling van omslag wijzigen",
  opCoverAdjust: "Omslag aanpassen",
  opMove: "Verplaatsen",
  opPin: "Vast- of losmaken",
  opEditNote: "Notitie bewerken",
  opTrash: "Naar prullenbak",
  opRestore: "Terugzetten uit prullenbak",
  opPurge: "Definitief verwijderen",
  opAttachImage: "Afbeelding toevoegen",
  opRenameMedia: "Media hernoemen",
  opSetProperty: "Eigenschap van notitie wijzigen",
  opRemoveProperty: "Eigenschap van notitie verwijderen",
  opReorderProperties: "Eigenschappen herschikken",
  opSetTemplate: "Eigenschapsjabloon wijzigen",
  opDeleteTemplate: "Eigenschapsjabloon verwijderen",
  opReorderTemplates: "Eigenschapsjablonen herschikken",
  opDatabaseLayout: "Databaseweergave wijzigen",
  opCreateCalendar: "Agenda maken",
  opUpdateCalendar: "Agenda wijzigen",
  opDeleteCalendar: "Agenda verwijderen",
  opCreateEvent: "Afspraak maken",
  opImportEvents: "Afspraken importeren",
  opUpdateEvent: "Afspraak wijzigen",
  opDeleteEvent: "Afspraak verwijderen",
  opSplitSeries: "Herhalende afspraak splitsen",
  causeImageMissing:
    "De afbeelding bij deze wijziging staat nog niet op dit apparaat. Hij uploadt vanzelf zodra de afbeelding er is, of probeer het nu opnieuw.",
  causeTooLarge:
    "Deze wijziging is te groot voor het huidige synchronisatieprotocol en kan alleen worden weggegooid.",
  causeUnsupported:
    "Het huidige synchronisatieprotocol ondersteunt deze wijziging niet, dus hij kan alleen worden weggegooid.",
  causeRestored: "Wacht vanuit een teruggezette back-up.",
  causeRejected: "De server heeft deze wijziging geweigerd.",
  stateFull:
    "De cloudopslag van deze werkruimte is vol. Je wijzigingen staan veilig op dit apparaat en de synchronisatie probeert het vanzelf opnieuw.",
  stateDenied:
    "De cloud weigerde deze werkruimte de toegang. Bekijk hieronder de geblokkeerde wijzigingen en probeer opnieuw te synchroniseren.",
  stateConflict:
    "De cloud kreeg een conflicterende upload van een ander apparaat. Synchroniseer opnieuw om alles samen te voegen.",
  stateProtocol:
    "Deze versie van de app en de cloud gebruiken verschillende synchronisatieprotocollen. Werk Skriuw bij en synchroniseer opnieuw.",
  stateReceipt:
    "De cloud weigerde de laatste uploadbevestiging. Synchroniseer opnieuw. Geblokkeerde wijzigingen staan hieronder.",
  stateCheckpoint:
    "De cloud weigerde het controlepunt van de werkruimte. Synchroniseer opnieuw. Geblokkeerde wijzigingen staan hieronder.",
  stateStorage:
    "De lokale synchronisatiewachtrij liep op een opslagfout. Synchroniseer opnieuw. Blijft het misgaan, kijk dan bij Gegevens.",
  stateNoKey:
    "Deze werkruimte is versleuteld en dit apparaat heeft geen sleutel. Vul de herstelcode in bij de versleutelingsinstellingen hierboven.",
  statePlaintext:
    "De cloud gaf onversleutelde inhoud terug voor deze versleutelde werkruimte en Skriuw heeft die geweigerd. Er is niets toegepast. Neem contact op met support als dit blijft gebeuren.",
  stateWrongKey:
    "De versleutelde cloudkopie kon niet worden geopend met de herstelcode van dit apparaat. Controleer de code. Klopt die, dan is de cloudkopie mogelijk aangepast.",
  stateOldServer:
    "De Skriuw-cloudserver is ouder dan deze app en kan de versleutelingssleutel van deze werkruimte niet bevestigen. Er is niets geüpload. De synchronisatie gaat verder zodra de server is bijgewerkt.",
  stateBlocked:
    "De synchronisatie is gestopt omdat de server een lokale wijziging weigerde. Geblokkeerde wijzigingen staan hieronder.",
  encryptionConnectFirst:
    "Verbind deze werkruimte met Skriuw-cloud om te versleutelen wat hij uploadt.",
  encryptionReadable:
    "Je cloudkopie is leesbaar voor de synchronisatiedienst. Versleutel hem zodat alleen jouw apparaten hem kunnen openen.",
  encryptionWriteDown:
    "Schrijf deze code nu op. Je hebt hem nodig om je cloudkopie op een ander apparaat te openen, en hij wordt niet nog een keer getoond.",
  encryptionActive:
    "Titels, inhoud, tags, personen en media worden versleuteld voordat ze dit apparaat verlaten. Raak je de herstelcode kwijt samen met elk apparaat dat de sleutel heeft, dan kan niemand de gesynchroniseerde inhoud terughalen.",
  encryptionLocked:
    "Deze werkruimte is versleuteld met een sleutel die dit apparaat niet heeft. Vul de herstelcode in om hier te blijven synchroniseren.",
  chunkCount: { one: "{{count}} deel", other: "{{count}} delen" },
};
