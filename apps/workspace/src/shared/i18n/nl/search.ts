import type { search as english } from "../en/search";
import type { Translation } from "../translate";

export const search: Translation<typeof english> = {
  notADate:
    "“{{name}}” is geen datum. Gebruik 2026, 2026-10, 2026-10-07, today of yesterday, met > of < om te vergelijken.",
  unknownTag: "Geen tag met de naam “{{name}}”.",
  unknownPerson: "Geen persoon met de naam “{{name}}”.",
  unknownProperty: "Geen eigenschap met de naam “{{name}}”.",
  ambiguousTags:
    "“{{name}}” komt overeen met {{total}} tags ({{labels}}). Hernoem er een om op naam te zoeken.",
  ambiguousPeople:
    "“{{name}}” komt overeen met {{total}} personen ({{labels}}). Hernoem er een om op naam te zoeken.",
  savedInvalid:
    "De opgeslagen zoekopdrachten zijn ongeldig. Zet een gecontroleerde back-up van je werkruimte terug.",
  savedLength: "Een zoekopdracht moet 1-{{max}} tekens bevatten.",
  savedFull:
    "Verwijder eerst een opgeslagen zoekopdracht voordat je er een toevoegt (maximaal {{limit}}).",
};
