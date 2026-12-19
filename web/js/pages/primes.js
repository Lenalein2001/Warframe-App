import { act, ago, api, art, esc, fmt, plat } from "../lib.js";
import * as drawer from "../drawer.js";

const defaults = { q: "", show: "all", unvaulted: false, unmastered: false, tracked: false };
const filters = { ...defaults };
const options = [["all","All sets"],["near","One copy away"],["started","In progress"],["complete","All parts collected"],["missing","No parts held"]];
const left = r => Math.max(0, r.need - r.have);
function missingPart(set, part) {
  const name = part.name.startsWith(set.name + " ") ? part.name.slice(set.name.length + 1) : part.name;
  const queued = set.queued?.[part.uid] || 0;
  const source = queued < part.need - part.have && (part.relics?.find(r => !r.vaulted) || part.relics?.[0]);
  const compare = source && set.category === "Warframes"
    ? `<a class="route-link" href="#relics?frame=${encodeURIComponent(set.name)}&amp;part=${encodeURIComponent(part.uid)}&amp;scope=all" aria-label="Compare relics for ${esc(part.name)}">Compare relics</a>` : "";
  return `<li><button class="chip" type="button" data-detail="${esc(part.uid)}">${esc(name)} &times;${fmt(part.need-part.have)}</button>
    ${queued ? `<span class="pill">${fmt(queued)} in Foundry</span>` : ""}
    ${source ? `<button type="button" class="route-link" data-relic="${esc(source.relic)}">${esc(source.relic)}${source.vaulted ? " (vaulted)" : ""}</button>` : ""}${compare}</li>`;
}
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig,
  s?.sources?.profile?.fetched, s?.tasks?.sig, s?.ready]);
let version = 0, last, owner, refresh;

export default {
  id: "primes", title: "Prime sets", icon: "primes",
  onState(s) { if (refresh && signature(s) !== last) refresh(); },
  async render(view, params, app) {
    const request = ++version, route = location.hash, key = app.state?.account?.key ?? null;
    if (owner !== key) {
      Object.assign(filters, defaults);
      view.innerHTML = '<p role="status">Loading selected account...</p>';
    }
    const requestedState = signature(app.state);
    if (last !== requestedState) view.innerHTML = '<p role="status">Loading set progress...</p>';
    owner = key; last = requestedState; refresh = app.refresh;
    const data = await api("primes/overview");
    if (app.active === false || request !== version || location.hash !== route) return;
    if (data.accountKey !== (app.state?.account?.key ?? null) || key !== data.accountKey || requestedState !== signature(app.state)) {
      last = ""; view.innerHTML = '<p role="status">Updating selected account...</p>'; return;
    }
    const tracked = new Set(data.tracked);
    if (!data.inventoryKnown) filters.show = "all";
    if (!data.masteryKnown) filters.unmastered = false;
    const sets = [...data.sets].sort((a,b) => (data.inventoryKnown &&
      (Number(a.complete) - Number(b.complete) || Number(!a.have) - Number(!b.have) || left(a) - left(b))) || a.name.localeCompare(b.name));
    let limit = 48;
    const el = s => view.querySelector(s);
    view.innerHTML = `<div class="page"><div class="page-head"><div class="grow"><h1>Prime sets</h1>
      <p>Parts held for one copy of each Prime set.${data.synced ? " Last synced " + ago(data.synced) + "." : ""}</p></div><a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      ${!data.inventoryKnown ? '<p class="callout">Waiting for inventory sync to confirm set progress.</p>' : ""}
      ${data.pending ? '<p class="callout info"><a href="#inventory?pending=1">Records awaiting sync</a> will count when inventory confirms them.</p>' : ""}
      <div class="toolbar"><input type="search" data-search placeholder="Set or part" aria-label="Search sets or parts" value="${esc(filters.q)}">
      <label>Progress <select data-progress ${data.inventoryKnown ? "" : "disabled"}>${options.map(([v,t])=>`<option value="${v}"${v === filters.show ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      ${[["tracked","On farming board"],["unvaulted","Unvaulted"],["unmastered","Not mastered"]].map(([v,t])=>`<label class="check"><input type="checkbox" data-filter="${v}"${filters[v] ? " checked" : ""}${v === "unmastered" && !data.masteryKnown ? " disabled" : ""}>${t}</label>`).join("")}
      <button type="button" class="ghost" data-reset>Clear filters</button><span class="count" data-count role="status"></span></div>
      <div class="prime-grid" data-sets></div><button type="button" class="ghost" data-more>Show more</button></div>`;

    const draw = () => {
      const q = filters.q.trim().toLowerCase();
      const rows = sets.filter(r => (!filters.tracked || tracked.has(r.uid)) && (!filters.unvaulted || !r.vaulted) &&
        (!filters.unmastered || r.status !== "mastered") && (!q || [r.name,...r.parts.map(p=>p.name)].some(n=>n.toLowerCase().includes(q))) &&
        (!data.inventoryKnown || filters.show === "all" || filters.show === "near" && left(r) === 1 || filters.show === "started" && r.have > 0 && !r.complete ||
         filters.show === "complete" && r.complete || filters.show === "missing" && !r.have));
      el("[data-count]").textContent = `${fmt(rows.length)} sets`;
      el("[data-reset]").disabled = Object.keys(defaults).every(k => filters[k] === defaults[k]);
      el("[data-sets]").innerHTML = rows.slice(0,limit).map(r => {
        const missing = data.inventoryKnown ? r.parts.filter(p=>p.have < p.need) : [];
        return `<article class="card prime-set"><div class="prime-heading">${r.image ? art(r.image,"sm") : ""}<div class="grow">
          <button type="button" class="relic-name" data-detail="${esc(r.uid)}">${esc(r.name)}</button>
          <div class="muted">${esc(r.category)}${r.owned ? " / Owned" : ""}${r.building ? " / In Foundry" : ""}${r.status === "mastered" ? " / Mastered" : r.status === "leveling" ? " / Leveling" : ""}</div></div>
          ${r.vaulted ? '<span class="pill vaulted">Vaulted</span>' : ""}</div>
          <div class="row"><b class="grow">${!data.inventoryKnown ? "Awaiting inventory" : r.complete ? "All parts collected" : `${fmt(r.have)} of ${fmt(r.need)} parts held`}</b>${r.setPrice != null ? `<span title="Set price">${plat(r.setPrice)}</span>` : ""}</div>
          ${data.inventoryKnown ? `<div class="bar thin"><i style="width:${Math.min(100, Math.max(0, 100*r.have/Math.max(1,r.need)))}%"></i></div>` : ""}
          ${missing.length ? `<div class="prime-missing"><span>Parts not held</span><ul>${missing.map(p => missingPart(r, p)).join("")}</ul></div>` : ""}
          ${r.category === "Warframes" && r.parts.some(p => p.relics?.length)
            ? `<a href="#relics?frame=${encodeURIComponent(r.name)}&amp;scope=all" aria-label="Find relics for ${esc(r.name)}">Find relics</a>` : ""}
          ${tracked.has(r.uid) ? `<a href="#farming?item=${encodeURIComponent("task:"+r.uid)}">View farming goal</a>` :
          data.accountKey ? `<button type="button" class="ghost" data-track="${esc(r.uid)}">Add to farming</button>` : ""}</article>`;
      }).join("") || '<p role="status">No matching Prime sets.</p>';
      el("[data-more]").hidden = rows.length <= limit;
    };
    const update = () => { limit = 48; draw(); };
    el("[data-search]").oninput = e => { filters.q = e.target.value; update(); };
    el("[data-progress]").onchange = e => { filters.show = e.target.value; update(); };
    for (const input of view.querySelectorAll("[data-filter]")) input.onchange = () => { filters[input.dataset.filter] = input.checked; update(); };
    el("[data-reset]").onclick = () => {
      Object.assign(filters, defaults); el("[data-search]").value = ""; el("[data-progress]").value = "all";
      for (const input of view.querySelectorAll("[data-filter]")) input.checked = false;
      update();
    };
    el("[data-more]").onclick = () => { limit += 48; draw(); };
    el("[data-sets]").onclick = async e => {
      const relic = e.target.closest("[data-relic]");
      if (relic) { drawer.openRelic(relic.dataset.relic); return; }
      const detail = e.target.closest("[data-detail]");
      if (detail) { drawer.open(detail.dataset.detail); return; }
      const button = e.target.closest("[data-track]");
      if (!button || button.disabled) return;
      button.disabled = true;
      const uid = button.dataset.track;
      const saved = await act("manual/task", { accountKey: data.accountKey, uid, onBoard: true }, "Added to farming");
      if (app.active === false || request !== version || route !== location.hash || key !== (app.state?.account?.key ?? null)) return;
      if (saved) { tracked.add(uid); draw(); window.dispatchEvent(new CustomEvent("wfp:changed")); }
      else button.disabled = false;
    };
    draw();
  }
};
