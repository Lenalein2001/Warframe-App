import { act, ago, api, art, esc, fmt, plat } from "../lib.js";
import * as drawer from "../drawer.js";
import { orderSets, planSet } from "../prime-plan.mjs";

const defaults = { q: "", show: "all", sort: "suggested", category: "", held: false, unvaulted: false, unmastered: false, tracked: false };
const filters = { ...defaults };
const options = [["all","All sets"],["near","One part short"],["started","In progress"],["complete","All parts held"],["missing","No parts held"]];
function relics(set, part) {
  const frame = set.category === "Warframes";
  const query = new URLSearchParams(frame ? { frame: set.name } : { equipment: set.uid });
  if (part) query.set(frame ? "part" : "component", part.uid);
  query.set("scope", "all");
  query.set("from", "primes");
  return "#relics?" + esc(query.toString());
}

function partName(set, part) {
  return part.name.startsWith(set.name + " ") ? part.name.slice(set.name.length + 1) : part.name;
}

function recipe(set) {
  const parts = set.parts.filter(p => p.need > 0).map(p =>
    `<span>${esc(partName(set, p))} <b>&times;${fmt(p.need)}</b></span>`);
  return parts.length ? `<div class="prime-recipe"><strong>Per set</strong> ${parts.join(" ")}</div>` : "";
}

function missingPart(set, { part, queued, missing, held }) {
  const name = partName(set, part);
  const source = missing && (held || part.relics?.find(r => !r.vaulted) || part.relics?.[0]);
  return `<li><div class="prime-part"><button class="item-link" type="button" data-detail="${esc(part.uid)}">${esc(name)}${missing ? " - " + fmt(missing) + " short" : ""}</button>
    ${queued ? `<span class="pill">${fmt(queued)} in Foundry</span>` : ""}
    ${source ? `<a class="route-link" href="${relics(set, part)}" aria-label="Compare relics for ${esc(part.name)}">Compare relics</a>` : ""}</div>
    ${source ? `<div class="prime-source"><button type="button" class="route-link" data-relic="${esc(source.relic)}">${esc(source.relic)}${held ? " " + esc(held.refinement) : ""}</button>
      ${held ? `<span>${fmt(held.copies)} held</span><strong title="Chance per opening">${held.chance == null ? "Odds unknown" : fmt(held.chance) + "%"}</strong>` : source.vaulted ? "Vaulted" : ""}</div>` : ""}</li>`;
}

function setCard(row, data, tracked) {
  const { set: r, parts, cost, target, best, oneLeft } = row;
  const progress = !data.inventoryKnown ? "Awaiting inventory" : r.complete ? "All parts held" : `${fmt(r.have)} of ${fmt(r.need)} parts held`;
  const status = [r.category, r.owned ? "Owned" : r.building ? "In Foundry" : "", r.status === "mastered" ? "Mastered" : r.status === "leveling" ? "Leveling" : "", r.vaulted ? "Vaulted" : ""].filter(Boolean);
  const badge = target && best ? (oneLeft ? "One drop left" : "Relic held") : "";
  const list = rows => `<ul>${rows.map(p => missingPart(r, p)).join("")}</ul>`;
  return `<article class="card prime-set${badge ? " prime-match" : ""}">
    <div class="prime-heading">${r.image ? art(r.image,"sm") : ""}<div class="grow">
      <button type="button" class="relic-name" data-detail="${esc(r.uid)}">${esc(r.name)}</button>
      <div class="muted">${status.map(esc).join(" / ")}</div></div>
      ${badge ? `<span class="pill">${badge}</span>` : ""}</div>
    <div class="prime-totals"><div class="prime-progress"><b>${progress}</b>${r.setPrice > 0 ? `<span>Set ${plat(r.setPrice)}</span>` : ""}</div>
      ${data.inventoryKnown ? `<div class="bar thin"><i style="width:${Math.min(100, Math.max(0, 100*r.have/Math.max(1,r.need)))}%"></i></div>` : ""}
      ${cost != null ? `<div class="prime-cost">Missing parts ${plat(cost)}</div>` : ""}</div>
    <div class="prime-parts">${recipe(r)}
    ${parts.length ? `<div class="prime-missing">${list(parts.slice(0, 1))}
      ${parts.length > 1 ? `<details><summary>${fmt(parts.length - 1)} more ${parts.length === 2 ? "part" : "parts"}</summary>${list(parts.slice(1))}</details>` : ""}</div>` : ""}
    </div>
    <footer>${tracked.has(r.uid) ? `<a href="#farming?item=${encodeURIComponent("task:"+r.uid)}">View farming goal</a>` :
      data.accountKey ? `<button type="button" class="ghost" data-track="${esc(r.uid)}">Add to farming</button>` : ""}
      ${r.parts.some(p => p.relics?.length) ? `<a href="${relics(r)}" aria-label="Find relics for ${esc(r.name)}">Find relics</a>` : ""}</footer>
    </article>`;
}
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig,
  s?.sources?.profile?.fetched, s?.tasks?.sig, s?.ready]);
let version = 0, last, owner, refresh;
let display = "cards";

export default {
  id: "primes", title: "Prime sets", icon: "primes",
  onState(s) { if (refresh && signature(s) !== last) refresh(); },
  async render(view, params, app) {
    const request = ++version, key = app.state?.account?.key ?? null;
    if (owner !== key) {
      Object.assign(filters, defaults);
      view.innerHTML = '<p role="status">Loading selected account...</p>';
    }
    const progress = params.get?.("progress");
    if (options.some(([value]) => value === progress)) {
      Object.assign(filters, defaults, { show: progress });
      history.replaceState(null, "", "#primes");
    }
    const route = location.hash;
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
    const confirmed = data.inventoryKnown && !data.pending && data.heldRelics != null;
    if (!confirmed) filters.held = false;
    const sets = data.sets.map(set => planSet(set, data));
    const categories = [...new Set(data.sets.map(s => s.category).filter(Boolean))].sort();
    if (!categories.includes(filters.category)) filters.category = "";
    const sorts = [
      ["suggested", confirmed ? "Suggested" : data.inventoryKnown ? "Progress" : "Name"],
      ...(confirmed ? [["progress","Progress"]] : []),
      ...(confirmed ? [["odds","Best owned odds"], ["cost","Lowest missing cost"]] : []),
      ...(data.inventoryKnown ? [["name","Name"]] : []), ["value","Highest set price"]
    ];
    if (!sorts.some(([key]) => key === filters.sort)) filters.sort = defaults.sort;
    let orderedBy;
    let limit = 48;
    const el = s => view.querySelector(s);
    view.innerHTML = `<div class="page prime-page"><div class="page-head"><div class="grow"><h1>Prime sets</h1>
      <p>${confirmed ? "Suggested sets favor new gear, relics you own and fewer missing parts. Odds are per opening." : "Parts held for one copy of each Prime set."}${data.synced ? " Last synced " + ago(data.synced) + "." : ""}</p></div><a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      ${!data.inventoryKnown ? '<p class="callout">Waiting for inventory sync to confirm set progress.</p>' : ""}
      ${data.pending ? '<p class="callout info"><a href="#inventory?pending=1">Records awaiting sync</a> will count when inventory confirms them.</p>' : ""}
      ${data.inventoryKnown && !data.pending && !confirmed ? '<p class="callout info">Relic suggestions need a verified inventory and Foundry sync.</p>' : ""}
      <div class="catalog-tools prime-tools"><label>Search<input type="search" data-search placeholder="Set or part" aria-label="Search sets or parts" value="${esc(filters.q)}"></label>
      <label>Category<select aria-label="Equipment type" data-category><option value="">All categories</option>${categories.map(c => `<option${filters.category === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label>Progress <select data-progress ${data.inventoryKnown ? "" : "disabled"}>${options.map(([v,t])=>`<option value="${v}"${v === filters.show ? " selected" : ""}>${v === "near" && confirmed ? "One drop left" : t}</option>`).join("")}</select></label>
      <label>Sort by<select data-order>${sorts.map(([v,t]) => `<option value="${v}"${filters.sort === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      </div><div class="toolbar catalog-scope prime-scope">
      ${[["held","Relic in stock"],["tracked","On farming board"],["unvaulted","Unvaulted"],["unmastered","Not mastered"]].map(([v,t])=>`<label class="check"><input type="checkbox" data-filter="${v}"${filters[v] ? " checked" : ""}${v === "unmastered" && !data.masteryKnown || v === "held" && !confirmed ? " disabled" : ""}>${t}</label>`).join("")}
      <button type="button" class="ghost" data-reset>Clear filters</button><div class="catalog-display"><span class="count" data-count role="status"></span>
      <div class="seg" role="group" aria-label="Prime set display">${["cards","list"].map(mode =>
        `<button type="button" data-display="${mode}" aria-pressed="${display === mode}" class="${display === mode ? "on" : ""}">${mode === "cards" ? "Cards" : "List"}</button>`).join("")}</div></div></div>
      <div class="prime-grid" data-sets data-mode="${display}"></div><button type="button" class="ghost" data-more>Show more</button></div>`;

    const draw = (append = false) => {
      const q = filters.q.trim().toLowerCase();
      if (orderedBy !== filters.sort) {
        orderedBy = filters.sort;
        sets.sort(orderSets(orderedBy, data.inventoryKnown));
      }
      const rows = sets.filter(({set:r, text, best, oneLeft}) => (!filters.category || filters.category === r.category) &&
        (!filters.held || best) && (!filters.tracked || tracked.has(r.uid)) && (!filters.unvaulted || !r.vaulted) &&
        (!filters.unmastered || r.status !== "mastered") && (!q || text.includes(q)) &&
        (!data.inventoryKnown || filters.show === "all" || filters.show === "near" && oneLeft || filters.show === "started" && r.have > 0 && !r.complete ||
         filters.show === "complete" && r.complete || filters.show === "missing" && !r.have));
      el("[data-count]").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "set" : "sets"}`;
      el("[data-reset]").disabled = Object.keys(defaults).every(k => filters[k] === defaults[k]);
      const grid = el("[data-sets]");
      el("[data-more]").hidden = rows.length <= limit;
      if (append) {
        grid.insertAdjacentHTML("beforeend", rows.slice(limit - 48, limit).map(row => setCard(row, data, tracked)).join(""));
        return;
      }
      grid.innerHTML = rows.slice(0, limit).map(row => setCard(row, data, tracked)).join("") ||
        '<p class="empty" role="status">No matching Prime sets. Try clearing the filters.</p>';
    };
    const update = () => { limit = 48; draw(); };
    const modes = view.querySelectorAll("[data-display]");
    for (const button of modes) button.onclick = () => {
      display = button.dataset.display;
      el("[data-sets]").dataset.mode = display;
      for (const mode of modes) {
        mode.classList.toggle("on", mode === button);
        mode.setAttribute("aria-pressed", String(mode === button));
      }
    };
    el("[data-search]").oninput = e => { filters.q = e.target.value; update(); };
    el("[data-category]").onchange = e => { filters.category = e.target.value; update(); };
    el("[data-order]").onchange = e => { filters.sort = e.target.value; update(); };
    el("[data-progress]").onchange = e => { filters.show = e.target.value; update(); };
    for (const input of view.querySelectorAll("[data-filter]")) input.onchange = () => { filters[input.dataset.filter] = input.checked; update(); };
    el("[data-reset]").onclick = () => {
      Object.assign(filters, defaults); el("[data-search]").value = ""; el("[data-progress]").value = "all";
      el("[data-order]").value = defaults.sort; el("[data-category]").value = "";
      for (const input of view.querySelectorAll("[data-filter]")) input.checked = false;
      update();
    };
    el("[data-more]").onclick = () => { limit += 48; draw(true); };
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
