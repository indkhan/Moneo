const api = window.moneoSetup;
const $ = id => document.getElementById(id);

function render(state) {
  $("title").textContent = state.phase === "failed" ? "Moneo could not start" : "Restoring your backup…";
  $("intro").hidden = state.phase === "failed";
  $("failure").hidden = state.phase !== "failed";
  $("version").textContent = `Moneo ${state.version}`;
  if (state.error) {
    $("error-summary").textContent = state.error.summary;
    $("error-detail").textContent = state.error.detail ?? "";
  }
}

for (const [id, action] of [["retry", api.retry], ["logs", api.openLogs], ["restore", api.restoreBackup], ["quit", api.quit]]) {
  const button = $(id);
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { await action(); } finally { button.disabled = false; }
  });
}

api.onState(render);
api.state().then(render);
