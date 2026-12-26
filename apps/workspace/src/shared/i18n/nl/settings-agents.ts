import type { settingsAgents as english } from "../en/settings-agents";
import type { Translation } from "../translate";

export const settingsAgents: Translation<typeof english> = {
  letCodingAgentsReadAndOrganise:
    "Laat programmeeragents deze werkruimte lezen en ordenen via MCP.",
  copiedWhat: "{{what}} gekopieerd",
  copyFailed: "Kon {{what}} niet kopiëren: {{error}}",
  off: "Uit. Agents kunnen niet bij deze werkruimte.",
  listening: "Luistert op {{url}}, alleen bereikbaar vanaf deze computer.",
  starting: "Starten…",
  accessUnreadable: "Agenttoegang kon niet worden gelezen. {{error}}",
  choosePort: "Kies een poort van 1024 tot en met 65535.",
  loading: "Agenttoegang laden…",
  preferences: "Voorkeuren voor agenttoegang",
  agentAccess: "Agenttoegang",
  accessKeywords:
    "mcp model context protocol claude code codex cursor agent automatisering api lokale server",
  letAgents: "Agents deze werkruimte laten gebruiken",
  letAgentsDetail:
    "Draait een lokale MCP-server waar programmeeragents zoals Claude Code verbinding mee maken. Ze kunnen notities, taken en databases lezen en ordenen zolang Skriuw open is. Verwijderen verplaatst alleen naar de prullenbak, en vergrendelde notities blijven voor ze dicht.",
  status: "Status",
  port: "Poort",
  portDetail: "Agents verbinden met deze poort op 127.0.0.1.",
  portLabel: "Poort voor agenttoegang",
  connectAgent: "Een agent verbinden",
  connectKeywords: "token bearer config json",
  claudeCode: "Claude Code",
  runOnce: "Voer dit één keer uit in een terminal.",
  claudeCommand: "de Claude Code-opdracht",
  copyCommand: "Opdracht kopiëren",
  otherClients: "Andere MCP-clients",
  otherClientsDetail:
    "Voeg dit toe aan de MCP-configuratie van de client. Het gebruikt het Streamable HTTP-transport met een bearer-token.",
  mcpConfiguration: "de MCP-configuratie",
  copyConfiguration: "Configuratie kopiëren",
  accessToken: "Toegangstoken",
  accessTokenDetail:
    "Wie dit token heeft en bij deze computer kan, kan je werkruimte wijzigen. Een nieuw token verbreekt elke agent die met het oude is ingesteld.",
  hide: "Verbergen",
  show: "Tonen",
  theToken: "het token",
  copy: "Kopiëren",
  replaceToken: "Token vervangen",
  agentsStop: "Verbonden agents stoppen met werken.",
  newToken: "Nieuw token",
  webClipper: "Webclipper",
  clipperKeywords: "browserextensie knippen bewaren pagina chrome firefox",
  letClipper: "De webclipper notities laten toevoegen",
  letClipperDetail:
    "De browserextensie Skriuw Web Clipper stuurt pagina's naar deze computer op dezelfde poort, zolang Skriuw open is. Hij kan alleen notities toevoegen en niets lezen of wijzigen.",
  clipperToken: "Token voor de clipper",
  clipperTokenDetail: "Plak dit in de opties van de extensie, met de poort hierboven.",
  theClipperToken: "het clippertoken",
  extensionStops: "De extensie werkt niet meer tot je het nieuwe plakt.",
};
