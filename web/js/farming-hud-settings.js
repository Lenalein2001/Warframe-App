import { api, esc } from "./lib.js";

const limit = 4;
const path = "farming/hud";

export async function wireFarmingGoals(root, account, isCurrent) {
  if (!account?.key) {
    root.innerHTML = '<p class="muted">Select an account to choose its overlay goals.</p>';
    return;
  }

  const ownsView = () => root.isConnected && isCurrent();
  const accountLabel = esc(account.name || "Selected account");
  const load = async () => {
    root.innerHTML = '<p class="muted" role="status">Loading farming goals...</p>';
    try {
      const data = await api(path);
      if (!ownsView()) return;
      if (data.accountKey !== account.key) throw new Error("Waiting for the selected account.");
      render(data);
    } catch (error) {
      if (!ownsView()) return;
      root.innerHTML = `<p class="muted" role="status">${esc(error.message)}</p>
        <button type="button" data-retry-farming-goals>Retry goal list</button>`;
      root.querySelector("[data-retry-farming-goals]").onclick = load;
    }
  };

  function render(initial, notice = "") {
    let saved = initial;
    let keys = new Set(saved.keys);
    let busy = false;
    root.innerHTML = `<form class="farming-goal-form">
      <h3>Overlay goals <span class="muted">for ${accountLabel}</span></h3>
      <fieldset class="farming-mode">
        <legend>Show on the overlay</legend>
        <label><input type="radio" name="farming-goal-mode" value="all" ${saved.mode === "all" ? "checked" : ""}> Automatic</label>
        <label><input type="radio" name="farming-goal-mode" value="selected" ${saved.mode === "selected" ? "checked" : ""}> Choose up to four</label>
      </fieldset>
      <p class="muted" data-farming-automatic>Uses your Overview pins first, then your farming board.</p>
      <fieldset class="farming-goal-list">
        <legend>Goals <span class="muted" data-farming-count aria-live="polite"></span></legend>
        ${saved.goals.length ? `<div class="farming-goals">${saved.goals.map(goal => `<label>
          <input type="checkbox" name="farming-goal" value="${esc(goal.key)}" ${keys.has(goal.key) ? "checked" : ""}>
          <span>${esc(goal.name)}</span>
        </label>`).join("")}</div>` : '<p class="muted">Pin an item in Overview or add a goal on the farming board.</p>'}
        <p class="muted" data-farming-empty>The overlay stays hidden when your selection is empty.</p>
      </fieldset>
      <div class="row wrap">
        <button type="submit" data-save-farming-goals>Apply goals</button>
        <span class="muted" role="status" data-farming-message>${esc(notice)}</span>
      </div>
    </form>`;

    const form = root.querySelector("form");
    const goalList = form.querySelector(".farming-goal-list");
    const modeControls = form.querySelector(".farming-mode");
    const save = form.querySelector("[data-save-farming-goals]");
    const status = form.querySelector("[data-farming-message]");
    const goals = [...form.querySelectorAll('[name="farming-goal"]')];
    const selectedMode = () => form.querySelector('[name="farming-goal-mode"]:checked').value;
    const changed = () => selectedMode() !== saved.mode ||
      (selectedMode() === "selected" && (keys.size !== saved.keys.length || saved.keys.some(key => !keys.has(key))));
    const update = () => {
      const custom = selectedMode() === "selected";
      goalList.hidden = !custom;
      form.querySelector("[data-farming-automatic]").hidden = custom;
      form.querySelector("[data-farming-count]").textContent = `${keys.size} of ${limit} selected`;
      form.querySelector("[data-farming-empty]").hidden = keys.size !== 0;
      for (const input of goals) {
        input.checked = keys.has(input.value);
        input.disabled = keys.size >= limit && !input.checked;
      }
      goalList.disabled = modeControls.disabled = busy;
      save.setAttribute("aria-disabled", String(busy || !changed()));
    };
    form.onchange = event => {
      if (event.target.name === "farming-goal") {
        if (!event.target.checked) keys.delete(event.target.value);
        else if (keys.size < limit) keys.add(event.target.value);
      }
      status.textContent = "";
      update();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !changed() || !ownsView()) return;
      const mode = selectedMode();
      busy = true;
      status.textContent = "Saving...";
      update();
      try {
        const data = await api(path, { accountKey: account.key, revision: saved.revision, mode, keys: mode === "selected" ? [...keys] : [] });
        if (!ownsView()) return;
        if (data.accountKey !== account.key) throw new Error("Waiting for the selected account.");
        saved = data;
        keys = new Set(data.keys);
        status.textContent = mode === "selected" && keys.size === 0 ? "Saved. The overlay will stay hidden for this account." : "Goals saved.";
      } catch (error) {
        if (!ownsView()) return;
        const fresh = await api(path).catch(() => null);
        if (!ownsView()) return;
        if (fresh && fresh.accountKey !== account.key) {
          root.innerHTML = '<p class="muted" role="status">Waiting for the selected account.</p>';
          return;
        }
        if (fresh && fresh.revision !== saved.revision) {
          render(fresh, "The goal list changed. Review it and apply your choices again.");
          root.querySelector("[data-save-farming-goals]").focus({ preventScroll: true });
          return;
        }
        status.textContent = error.message;
      } finally {
        if (ownsView() && form.isConnected) {
          busy = false;
          update();
        }
      }
    };
    update();
  }
  await load();
}
