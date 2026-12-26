import type { sync as english } from "../en/sync";
import type { Translation } from "../translate";

export const sync: Translation<typeof english> = {
  couldNotStart: "Synchronisatie kon niet starten: {{reason}}",
  stateRequestFailed: "de status van de cloudwerkruimte kon niet worden opgevraagd: {{status}}",
  stateResponseInvalid: "het antwoord over de status van de cloudwerkruimte was ongeldig",
  deferredChanges: {
    one: "1 wijziging heeft een nieuwere versie van Skriuw nodig. Die is op dit apparaat opgeslagen en verschijnt na het bijwerken.",
    other:
      "{{formatted}} wijzigingen hebben een nieuwere versie van Skriuw nodig. Ze zijn op dit apparaat opgeslagen en verschijnen na het bijwerken.",
  },
  archiveIncomplete:
    "Een deel van deze werkruimte heeft een nieuwere versie van Skriuw nodig. Het verschijnt na het bijwerken.",
  reconnectFailed: "cloudsynchronisatie kon na {{attempts}} pogingen niet worden hersteld",
  deviceMismatch: "de cloud gaf bij het instellen een andere apparaatidentiteit terug",
  linkedElsewhere:
    "Deze lokale werkruimte is gekoppeld aan een andere cloudwerkruimte. Meld je weer aan bij het oorspronkelijke account en de oorspronkelijke cloudomgeving, of open een nieuwe lokale werkruimte voordat je een ander account koppelt.",
  sessionExpired: "je Skriuw-sessie is verlopen; meld je opnieuw aan",
  deviceNotAllowed: "dit apparaat mag geen cloudsynchronisatie gebruiken",
  cloudUnavailable: "Skriuw cloud is tijdelijk niet beschikbaar",
  setupRejected: "Skriuw cloud heeft het verzoek om synchronisatie in te stellen geweigerd",
  provisioningInvalid: "het antwoord van de cloud bij het instellen was ongeldig",
  notConfigured: "Cloudsynchronisatie is niet ingesteld in deze versie.",
  unusableWorkspace: "de cloud gaf een onbruikbare werkruimte-identiteit terug",
};
