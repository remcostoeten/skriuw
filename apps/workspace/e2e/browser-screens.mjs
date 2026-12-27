import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectCdp,
  delay,
  evaluate,
  launchChrome,
  startViteServer,
  stopProcess,
  waitFor,
  waitForServer,
} from "./chrome-harness.mjs";

/**
 * Opens every screen whose code loads after the first render, against the
 * production build: once as the first screen and once by navigating there.
 * Only a built app has the chunks that could fail to load or run out of order.
 */

const appDirectory = new URL("..", import.meta.url).pathname;
const port = 4196;
const baseUrl = `http://127.0.0.1:${port}/`;
const profileDirectory = await mkdtemp(join(tmpdir(), "skriuw-browser-screens-"));
let server;
let browser;
let socket;

const SCREENS = [
  { hash: "#/trash", shows: heading("Trash") },
  { hash: "#/tags", shows: heading("Tags") },
  { hash: "#/people", shows: heading("People") },
  { hash: "#/media", shows: heading("Media") },
  { hash: "#/tasks", shows: heading("Tasks") },
  { hash: "#/database", shows: heading("All notes") },
  { hash: "#/history/missing", shows: heading("History") },
];

const APP_BOOTED = `Boolean(document.querySelector("main"))`;

const TURN_ON_CALENDAR = `(() => {
  const toggle = [...document.querySelectorAll("input[type=checkbox], [aria-pressed], [role=switch]")]
    .find((candidate) => candidate.closest("label, div")?.textContent.startsWith("Calendar preview"));
  toggle?.click();
  return Boolean(toggle);
})()`;
const CALENDAR_SHOWN = `location.hash.startsWith("#/calendar") && Boolean(document.querySelector('[aria-label*="calendar" i]'))`;

function heading(name) {
  return `[...document.querySelectorAll("h1, h2, h3")].some((node) => node.textContent.trim().endsWith(${JSON.stringify(name)}))`;
}

function pressButton(text) {
  return `(() => {
    const button = [...document.querySelectorAll("button")]
      .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(text)});
    button?.click();
    return Boolean(button);
  })()`;
}

try {
  server = startViteServer(appDirectory, port, ["preview", "--strictPort"]);
  await waitForServer(server, baseUrl);
  const launched = await launchChrome(profileDirectory);
  browser = launched.child;
  socket = await connectCdp(launched.webSocketUrl);
  const cdp = socket;
  const { targetId } = await cdp.send("Target.createTarget", { url: baseUrl });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await waitFor(cdp, sessionId, APP_BOOTED, "first application boot", 600);

  for (const screen of SCREENS) {
    await open(cdp, sessionId, screen.hash);
    await waitFor(cdp, sessionId, screen.shows, `${screen.hash} as the first screen`, 600);
  }

  await open(cdp, sessionId, "#/notes");
  await waitFor(cdp, sessionId, APP_BOOTED, "notes", 600);
  await delay(1_000);
  for (const screen of SCREENS) {
    if (await evaluate(cdp, sessionId, screen.shows)) {
      throw new Error(`${screen.hash} cannot be told apart from the notes screen`);
    }
  }
  for (const screen of SCREENS) {
    await evaluate(cdp, sessionId, `location.hash = ${JSON.stringify(screen.hash)}`);
    await waitFor(cdp, sessionId, screen.shows, `${screen.hash} after navigating`);
  }

  await evaluate(cdp, sessionId, `location.hash = "#/notes"`);
  await delay(300);
  for (const type of ["keyDown", "keyUp"]) {
    await cdp.send(
      "Input.dispatchKeyEvent",
      { type, modifiers: 2, key: ",", code: "Comma", windowsVirtualKeyCode: 188 },
      sessionId,
    );
  }
  await waitFor(cdp, sessionId, heading("Settings"), "the settings dialog");

  await evaluate(cdp, sessionId, pressButton("Editor"));
  await waitFor(cdp, sessionId, TURN_ON_CALENDAR, "the calendar setting");
  await delay(1_000);
  await open(cdp, sessionId, "#/calendar");
  await waitFor(cdp, sessionId, CALENDAR_SHOWN, "the calendar as the first screen", 600);
  await evaluate(cdp, sessionId, `location.hash = "#/notes"`);
  await delay(300);
  await evaluate(cdp, sessionId, `location.hash = "#/calendar"`);
  await waitFor(cdp, sessionId, CALENDAR_SHOWN, "the calendar after navigating");

  await evaluate(cdp, sessionId, `localStorage.setItem("skriuw:on-screen-keyboard:v1", "on")`);
  await open(cdp, sessionId, "#/notes");
  await waitFor(
    cdp,
    sessionId,
    `Boolean(document.querySelector("[data-code]"))`,
    "the on-screen keyboard",
    600,
  );

  process.stdout.write(
    `browser screens passed: ${SCREENS.length} screens drawn on load and on navigation, settings, calendar and on-screen keyboard open\n`,
  );
} finally {
  socket?.close();
  await stopProcess(browser, "SIGKILL");
  await stopProcess(server, "SIGTERM");
  await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

async function open(cdp, sessionId, hash) {
  await cdp.send("Page.navigate", { url: "about:blank" }, sessionId);
  await delay(100);
  await cdp.send("Page.navigate", { url: `${baseUrl}${hash}` }, sessionId);
  await delay(300);
}
