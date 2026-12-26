const form = document.getElementById("form");
const input = document.getElementById("title");
const status = document.getElementById("status");

function invoke(command, args) {
  return window.__TAURI_INTERNALS__.invoke(command, args);
}

function report(error) {
  status.textContent = String(error);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const title = input.value.trim();
  if (title) {
    invoke("submit_quick_add_task", { title }).catch(report);
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    invoke("close_quick_add_window").catch(report);
  }
});

input.focus();
