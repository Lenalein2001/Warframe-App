import { api, esc } from "./lib.js";

// A report and its minute refresh must both belong to the current route and selected account.
export function accountReport(id, title, paint, signature, revision = JSON.stringify) {
  let version = 0, latest, update;
  return {
    id, title, icon: id,
    onState(state) {
      if (update && latest !== signature(state)) update();
    },
    async render(view, params, app) {
      const generation = ++version, route = location.hash, owner = app.state.account?.key ?? null;
      const current = () => app.active !== false && generation === version && location.hash === route && owner === (app.state?.account?.key ?? null);
      latest = signature(app.state);
      update = app.refresh;
      const waiting = `<div class="page"><h1>${title}</h1><p role="status">Loading selected account...</p></div>`;
      view.innerHTML = waiting;
      let last;
      async function load() {
        try {
          const result = await api(id);
          if (!current()) return;
          if (result.accountKey !== owner) {
            view.innerHTML = waiting;
            last = latest = undefined;
            return;
          }
          const value = revision(result);
          if (last !== value) { paint(view, result, params); last = value; }
        } catch (error) {
          if (current()) {
            last = undefined;
            view.innerHTML = `<div class="page"><h1>${title}</h1><p class="callout" role="status">${esc(error.message)}</p></div>`;
          }
        }
      }
      await load();
      if (current()) app.every(load, 60000);
    }
  };
}

export function sectionNav(page, key, choices, selected, label) {
  return `<nav class="section-nav" aria-label="${label}">${choices.map(([value, text]) =>
    `<a href="#${page}?${key}=${value}" ${value === selected ? 'aria-current="page"' : ""}>${text}</a>`).join("")}</nav>`;
}
