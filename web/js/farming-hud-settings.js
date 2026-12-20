import { api, esc, icon } from "./lib.js";
import { renderFarming } from "./overlay-render.mjs";

const limit = 4;
const path = "farming/hud";

export async function wireFarmingGoals(root, preview, account, isCurrent) {
  function previewMessage(message) {
    const note = document.createElement("span");
    note.className = "farming-preview-empty muted";
    note.textContent = message;
    preview.replaceChildren(note);
  }
  if (!account?.key) {
    previewMessage("No account selected");
    root.innerHTML = '<p class="muted">Select an account to choose its overlay goals.</p>';
    return;
  }

  const ownsView = () => root.isConnected && isCurrent();
  const accountLabel = esc(account.name || "Selected account");
  const load = async () => {
    previewMessage("Loading goals...");
    root.innerHTML = '<p class="muted" role="status">Loading farming goals...</p>';
    try {
      const data = await api(path);
      if (!ownsView()) return;
      if (data.accountKey !== account.key) throw new Error("Waiting for the selected account.");
      render(data);
    } catch (error) {
      if (!ownsView()) return;
      previewMessage("Preview unavailable");
      root.innerHTML = `<p class="muted" role="status">${esc(error.message)}</p>
        <button type="button" data-retry-farming-goals>Retry goal list</button>`;
      root.querySelector("[data-retry-farming-goals]").onclick = load;
    }
  };

  function render(initial, notice = "") {
    let saved = initial;
    let keys = [...saved.keys];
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
        <ol class="farming-order" aria-label="Selected goals in overlay order" hidden></ol>
        ${saved.goals.length ? `<ul class="farming-goals" aria-label="Available goals">${saved.goals.map(goal => `<li><label>
          <input type="checkbox" name="farming-goal" value="${esc(goal.key)}">
          <span>${esc(goal.name)}</span>
        </label></li>`).join("")}</ul>` : '<p class="muted">Pin an item in Overview or add a goal on the farming board.</p>'}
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
    const ordered = form.querySelector(".farming-order");
    const available = form.querySelector(".farming-goals");
    const byKey = new Map(initial.goals.map(goal => [goal.key, goal]));
    const byInput = new Map(goals.map(input => [input.value, input]));
    const selectedMode = () => form.querySelector('[name="farming-goal-mode"]:checked').value;
    const changed = () => selectedMode() !== saved.mode ||
      (selectedMode() === "selected" && (keys.length !== saved.keys.length || saved.keys.some((key, i) => key !== keys[i])));
    const updateControls = () => {
      goalList.disabled = modeControls.disabled = busy;
      save.setAttribute("aria-disabled", String(busy || !changed()));
    };
    function updateList(custom) {
      goalList.hidden = !custom;
      form.querySelector("[data-farming-automatic]").hidden = custom;
      form.querySelector("[data-farming-count]").textContent = `${keys.length} of ${limit} selected`;
      form.querySelector("[data-farming-empty]").hidden = keys.length !== 0;
      ordered.hidden = !keys.length;
      if (available) available.hidden = keys.length === goals.length;
      const focused = form.contains(document.activeElement) ? document.activeElement : null;
      // Reuse checkbox nodes when their row moves, retaining their identity and focus.
      for (let i = goals.length - 1, next = null; i >= 0; i--) {
        const input = goals[i], row = input.closest("li");
        input.checked = keys.includes(input.value);
        input.disabled = keys.length >= limit && !input.checked;
        if (input.checked) continue;
        if (row.parentElement !== available) {
          row.querySelector(".farming-move")?.remove();
          available.insertBefore(row, next);
        }
        next = row;
      }
      keys.forEach((key, index) => {
        const row = byInput.get(key).closest("li");
        if (ordered.children[index] !== row) ordered.insertBefore(row, ordered.children[index] ?? null);
        let moves = row.querySelector(".farming-move");
        if (!moves) {
          moves = document.createElement("span");
          moves.className = "farming-move";
          for (const direction of ["up", "down"]) {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.move = direction;
            button.title = `Move ${byKey.get(key).name} ${direction}`;
            button.setAttribute("aria-label", button.title);
            button.innerHTML = icon("down");
            moves.append(button);
          }
          row.append(moves);
        }
        moves.firstElementChild.setAttribute("aria-disabled", String(index === 0));
        moves.lastElementChild.setAttribute("aria-disabled", String(index === keys.length - 1));
      });
      if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    }

    function paint(previousOrder = null) {
      const custom = selectedMode() === "selected";
      updateList(custom);
      const rows = custom ? keys.map(key => byKey.get(key)) : saved.goals;
      if (!rows.length) previewMessage(custom ? "No goals selected" : "No pinned goals yet");
      else {
        preview.innerHTML = renderFarming({ rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), confirmed: false, fissure: saved.fissure });
        if (previousOrder && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          preview.querySelectorAll(".farming-hud__goal").forEach((row, i) => {
            const offset = previousOrder.indexOf(keys[i]) - i;
            if (offset) row.animate([{ transform: `translateY(${offset * 100}%)` }, { transform: "none" }], { duration: 150, easing: "ease-out" });
          });
        }
      }
      updateControls();
    }
    form.onchange = event => {
      if (busy || !ownsView()) return;
      if (event.target.name === "farming-goal") {
        if (!event.target.checked) keys = keys.filter(key => key !== event.target.value);
        else if (keys.length < limit && !keys.includes(event.target.value)) keys.push(event.target.value);
      }
      status.textContent = "";
      paint();
    };
    ordered.onclick = event => {
      const button = event.target.closest("[data-move]");
      if (!button || busy || !ownsView() || button.getAttribute("aria-disabled") === "true") return;
      const key = button.closest("li").querySelector("input").value;
      const from = keys.indexOf(key), to = from + (button.dataset.move === "up" ? -1 : 1);
      const previous = [...keys];
      [keys[from], keys[to]] = [keys[to], keys[from]];
      paint(previous);
      status.textContent = `${byKey.get(key).name}, position ${to + 1} of ${keys.length}.`;
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !changed() || !ownsView()) return;
      const mode = selectedMode();
      busy = true;
      status.textContent = "Saving...";
      updateControls();
      try {
        const data = await api(path, { accountKey: account.key, revision: saved.revision, mode, keys: mode === "selected" ? [...keys] : [] });
        if (!ownsView()) return;
        if (data.accountKey !== account.key) throw new Error("Waiting for the selected account.");
        saved = data;
        keys = [...data.keys];
        status.textContent = mode === "selected" && keys.length === 0 ? "Saved. The overlay will stay hidden for this account." : "Goals saved.";
        paint();
      } catch (error) {
        if (!ownsView()) return;
        const fresh = await api(path).catch(() => null);
        if (!ownsView()) return;
        if (fresh && fresh.accountKey !== account.key) {
          previewMessage("Preview unavailable");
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
          updateControls();
        }
      }
    };
    paint();
  }
  await load();
}
