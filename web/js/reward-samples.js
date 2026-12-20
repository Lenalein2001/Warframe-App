// This switch belongs to the current game session, never to saved settings.
export function wireRewardSamples(container, owner, isCurrent, api, every, route = "rewards/samples") {
  const button = container.querySelector("button");
  const status = container.querySelector("[role=status]");
  const path = container.querySelector("code");
  let enabled = false, writing = false, revision = 0;

  async function refresh(change = false) {
    if (!isCurrent() || writing) return;
    const request = ++revision;
    if (change) {
      button.disabled = true;
      writing = true;
    }
    try {
      const state = await api(route, change ? { enabled: !enabled, accountKey: owner } : undefined);
      if (!isCurrent() || request !== revision) return;
      enabled = state.enabled === true;
      const full = state.count >= state.limit;
      button.textContent = enabled ? "Stop saving" : "Start saving";
      button.disabled = !enabled && (state.busy || !state.ready || full || state.count < 0);
      path.textContent = state.path;
      status.textContent = state.count < 0 ? "Can't access the sample folder."
        : full ? "Folder full. Move samples out to save more."
        : state.busy ? "Stop the other sample collection first."
        : state.readerReady === false ? "Install OCR to save reward samples."
        : !state.ready ? "Select your in-game account and turn on automatic reward reading."
        : (enabled ? "Saving. " : "") + state.count + " of " + state.limit + " saved.";
    } catch (error) {
      if (!isCurrent() || request !== revision) return;
      status.textContent = error.message || "Couldn't check reward samples.";
      button.disabled = !enabled;
    } finally {
      if (change) writing = false;
    }
  }
  button.onclick = () => refresh(true);
  every(() => refresh(), 5000);
  return refresh();
}
