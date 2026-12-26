const status = document.getElementById("status");
const buttons = document.querySelectorAll("button[data-kind]");

async function clip(kind) {
  for (const button of buttons) button.disabled = true;
  status.textContent = "Clipping…";
  const result = await chrome.runtime.sendMessage({ kind });
  status.textContent = result?.message ?? "The clip did not finish.";
  for (const button of buttons) button.disabled = false;
}

for (const button of buttons) {
  button.addEventListener("click", () => void clip(button.dataset.kind));
}
void chrome.action.setBadgeText({ text: "" });
