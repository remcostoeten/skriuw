import { DEFAULT_PORT } from "./bridge.js";

const form = document.getElementById("options");
const status = document.getElementById("status");

async function load() {
  const settings = await chrome.storage.local.get(["port", "token"]);
  form.elements.namedItem("token").value = settings.token ?? "";
  form.elements.namedItem("port").value = settings.port ?? DEFAULT_PORT;
}

async function save() {
  const data = new FormData(form);
  await chrome.storage.local.set({
    token: String(data.get("token")).trim(),
    port: Number(data.get("port")),
  });
  status.textContent = "Saved.";
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void save();
});
void load();
