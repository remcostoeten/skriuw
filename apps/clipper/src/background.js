import { sendClip } from "./bridge.js";
import { extractInPage } from "./extract.js";

async function readPage(tabId, kind) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: extractInPage,
    args: [kind],
  });
  return injection?.result;
}

async function clipActiveTab(kind) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { ok: false, message: "There is no page to clip." };
  let page;
  try {
    page = await readPage(tab.id, kind);
  } catch {
    return { ok: false, message: "The browser does not let extensions read this page." };
  }
  if (!page?.markdown) {
    const message =
      kind === "selection" ? "Nothing is selected." : "This page has no text to clip.";
    return { ok: false, message };
  }
  return sendClip(await chrome.storage.local.get(["port", "token"]), page);
}

async function clipAndShow(kind) {
  const result = await clipActiveTab(kind);
  await chrome.action.setBadgeText({ text: result.ok ? "OK" : "!" });
  await chrome.action.setTitle({ title: result.message });
  return result;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "page", title: "Clip page to Skriuw", contexts: ["page"] });
  chrome.contextMenus.create({
    id: "selection",
    title: "Clip selection to Skriuw",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  void clipAndShow(info.menuItemId === "selection" ? "selection" : "page");
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "clip-page") void clipAndShow("page");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.kind !== "page" && message?.kind !== "selection") return false;
  void clipAndShow(message.kind).then(sendResponse);
  return true;
});
