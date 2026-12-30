// Mastery: everything that gives mastery, what is left, and what to do about it.

import { $, api, art, esc, fmt, partPips, STATUS, statusPill } from "../lib.js";
import { catalogOrder } from "../catalog-order.mjs";
import * as drawer from "../drawer.js";

const defaults = { q: "", order: "", status: "todo", cat: "", prime: "", layout: "table", unvaulted: false, buildable: false, maxMr: "", limit: 300 };

const st = { ...defaults };
let shownAccount, shownInventory, refreshMastery, renderVersion = 0;
const inventoryState = s => JSON.stringify([s.account?.key, s.sources?.inventory?.baseline, s.sources?.profile?.fetched, s.mastery?.points, s.ready]);
const STATUS_FILTERS = [["todo", "To do"], ["owned", "Owned to level"], ["missing", STATUS.missing], ["leveling", STATUS.leveling], ["mastered", STATUS.mastered], ["", "All"]];

function next(r, inventoryKnown) {
  if (r.status === "unknown") return "";
  if (r.status === "mastered") return "";
  if (r.owned > 0) return Number.isFinite(r.maxPoints) && Number.isFinite(r.points)
    ? `Owned - ${fmt(Math.max(0, r.maxPoints - r.points))} mastery XP left` : "Owned";
  if (r.building) return `<span class="lotus">In Foundry</span>`;
  const parts = r.parts || [];
  if (r.status === "leveling") return r.ownershipKnown ? "Previously ranked - reacquire to continue" : "Previously ranked - ownership unknown";
  if (!inventoryKnown) return "Awaiting inventory";
  if (!parts.length) return r.requires?.length ? `Needs ${esc(r.requires.join(", "))}` : "";
  if (r.buildable) return `<span class="lotus">All parts or blueprints held</span>`;
  const have = parts.reduce((sum, p) => sum + Math.min(p.have, p.need), 0);
  const total = parts.reduce((sum, p) => sum + p.need, 0);
  const farm = (r.farm || [])[0];
  return `${fmt(have)}/${fmt(total)} parts or blueprints${farm ? ` - <span class="muted">${esc(farm.relics[0] || "")}</span>` : ""}`;
}

export default {
  id: "mastery",
  title: "Mastery",
  icon: "mastery",
  onState(state) {
    if (refreshMastery && shownInventory !== inventoryState(state)) refreshMastery();
  },
  async render(view, params, app) {
    const version = ++renderVersion, account = app.state.account?.key ?? null;
    const waiting = '<p role="status">Updating selected account...</p>';
    if (shownAccount !== account) {
      view.innerHTML = waiting;
      Object.assign(st, defaults, { layout: st.layout });
    }
    shownAccount = account;
    shownInventory = inventoryState(app.state);
    refreshMastery = app.refresh;
    if (params.get("show") === "owned") {
      Object.assign(st, defaults, { layout: st.layout, status: "owned" });
      history.replaceState(null, "", "#mastery");
    }
    const route = location.hash;
    const response = await api("mastery/overview");
    if (app.active === false || version !== renderVersion || route !== location.hash) return;
    if (!response.loading && (account !== response.accountKey || account !== (app.state.account?.key ?? null))) {
      shownInventory = "";
      view.innerHTML = waiting;
      return;
    }
    const data = response.items;
    if (response.loading) {
      view.innerHTML = `<div class="page"><div class="empty"><b>Downloading game data...</b>${esc(response.error || "")}</div></div>`;
      setTimeout(() => { if (version === renderVersion && route === location.hash) app.refresh(); }, 2500);
      return;
    }
    const known = response.masteryKnown === true;
    if (!known && st.order === "xp") st.order = "";
    const orders = [["name", "Name"], ["mr", "Lowest MR"], ...(known ? [["xp", "Least XP left"]] : [])];
    const order = () => st.order || (known && st.status === "owned" ? "xp" : "name");
    const categoriesOpen = view.querySelector?.(".mastery-categories")?.open;
    const filtersOpen = view.querySelector?.(".mastery-filters")?.open;
    const cats = (app.state.mastery?.byCategory || []);
    const allCats = [...new Set(data.map((r) => r.category))].sort();
    view.innerHTML = `<div class="page mastery-page">
      <div class="page-head"><div><h1>Mastery</h1><p>${known ? `${fmt(app.state.mastered)} of ${fmt(app.state.total)} mastered - ${fmt(app.state.mastery?.total)}${app.state.mastery?.lacks ? "+" : ""} mastery XP - ${fmt(app.state.mastery?.points)} of ${fmt(app.state.mastery?.possible)} from gear.` : "Waiting for a profile or inventory sync to show mastery progress."}</p></div></div>
      <details class="mastery-categories" ${known ? (categoriesOpen ? "open" : "") : "hidden"}><summary>Progress by category</summary><div class="tiles">${cats.map((c) => `<button type="button" class="tile" data-cat="${esc(c.category)}">
          <div class="row spread"><span class="muted" style="font-size:12.5px">${esc(c.category)}</span><span class="num" style="font-size:12.5px">${c.mastered}/${c.total}</span></div>
          <div class="bar thin" style="margin-top:8px"><i style="width:${(100 * c.mastered / Math.max(1, c.total)).toFixed(1)}%"></i></div></button>`).join("")}</div></details>
      <div class="catalog-tools mastery-tools">
        <label>Search<input type="search" id="q" placeholder="Equipment name" value="${esc(st.q)}" aria-label="Search equipment"></label>
        <label>Category<select id="cat" aria-label="Category"><option value="">All categories</option>${allCats.map((c) => `<option ${st.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
        <label>Sort by<select id="order">${orders.map(([v,l]) => `<option value="${v}"${order() === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <div class="toolbar catalog-scope">
        <div class="seg" id="status" role="group" aria-label="Mastery status">${STATUS_FILTERS.map(([v, l]) => `<button data-v="${v}" ${!known && v ? "disabled" : ""} aria-pressed="${(known ? st.status : "") === v}" class="${(known ? st.status : "") === v ? "on" : ""}">${l}</button>`).join("")}</div>
        <div class="catalog-display"><span class="count" id="cnt" role="status"></span>
        <div class="seg" id="layout" role="group" aria-label="Mastery display">
          <button data-v="table" aria-pressed="${st.layout === "table"}" class="${st.layout === "table" ? "on" : ""}">Table</button>
          <button data-v="cards" aria-pressed="${st.layout === "cards"}" class="${st.layout === "cards" ? "on" : ""}">Cards</button>
        </div></div>
      </div>
      <details class="mastery-filters" ${filtersOpen ? "open" : ""}><summary>Equipment filters <span id="appliedFilters"></span></summary>
      <div class="toolbar">
        <select id="mr" aria-label="Mastery rank needed"><option value="">Any MR</option>${[...new Set([0, ...data.map(r => r.masteryReq || 0)])].sort((a,b) => a-b).map(i => `<option value="${i}" ${String(st.maxMr) === String(i) ? "selected" : ""}>MR ${i} or lower</option>`).join("")}</select>
        <select id="prime" aria-label="Prime filter"><option value="" ${st.prime === "" ? "selected" : ""}>All items</option><option value="prime" ${st.prime === "prime" ? "selected" : ""}>Primes only</option><option value="nonprime" ${st.prime === "nonprime" ? "selected" : ""}>Non-Primes only</option></select>
        <label class="check"><input type="checkbox" id="unv" ${st.unvaulted ? "checked" : ""}>Unvaulted</label>
        <label class="check" title="Includes unbuilt blueprints. Check the recipe for materials and equipment."><input type="checkbox" id="bld" ${response.inventoryKnown ? "" : "disabled"} ${response.inventoryKnown && st.buildable ? "checked" : ""}>All parts or blueprints held</label>
        <button type="button" class="ghost" id="resetEquipment">Clear equipment filters</button>
      </div></details>
      <div id="results"><div class="table-wrap" id="table-view"><table class="table mastery-table">
        <thead><tr><th>Item</th><th>Category</th><th class="r">MR</th><th class="mastery-rank">Rank</th><th>Status</th><th>Next</th></tr></thead>
        <tbody id="tb"></tbody></table></div><div class="cards" id="card-view" hidden></div></div>
      <div id="more" style="margin-top:12px"></div></div>`;
    const emptyHint = () => st.status === "owned" && !response.inventoryKnown ? "Sync an inventory to see owned gear." : "Try another filter.";
    let sorted, lastOrder;
    const draw = () => {
      if (lastOrder !== order()) {
        $("#order").value = lastOrder = order();
        sorted = [...data].sort(catalogOrder(lastOrder));
      }
      const applied = [st.cat, st.prime, st.maxMr !== "", st.unvaulted, response.inventoryKnown && st.buildable].filter(Boolean).length;
      $("#appliedFilters").textContent = applied ? `(${applied} active)` : "";
      $("#resetEquipment").disabled = !applied;
      const q = st.q.trim().toLowerCase();
      const rows = sorted.filter((r) =>
        (!known || st.status === "" || (st.status === "owned" ? r.owned > 0 && r.status !== "mastered" : st.status === "todo" ? r.status !== "mastered" && r.status !== "unknown" : r.status === st.status)) &&
        (!st.cat || r.category === st.cat) && (!st.prime || (st.prime === "prime" ? r.isPrime : !r.isPrime)) && (!st.unvaulted || !r.vaulted) &&
        (!response.inventoryKnown || !st.buildable || r.buildable) && (!q || r.name.toLowerCase().includes(q)) &&
        (st.maxMr === "" || (r.masteryReq || 0) <= Number(st.maxMr)));
      $("#cnt").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "item" : "items"}`;
      $("#table-view").hidden = st.layout !== "table";
      $("#card-view").hidden = st.layout !== "cards";
      const visible = rows.slice(0, st.limit);
      $("#tb").innerHTML = st.layout === "table" ? visible.map((r) => `<tr class="click" data-uid="${esc(r.uid)}">
          <td><div class="row">${r.image ? art(r.image, "sm") : ""}<button type="button" class="item-link">${esc(r.name)}</button>
            ${r.vaulted ? `<span class="pill vaulted">vaulted</span>` : ""}</div></td>
          <td class="muted">${esc(r.category)}</td><td class="r num">${r.masteryReq || ""}</td>
          <td>${r.status === "unknown" ? '<span class="muted">Unknown</span>' : `<div class="row"><div class="bar thin grow ${r.status === "mastered" ? "" : "lotus"}"><i style="width:${(100 * r.rank / Math.max(1, r.maxRank)).toFixed(0)}%"></i></div>
            <span class="num muted rank-value">${r.rank}/${r.maxRank}</span></div>`}</td>
          <td>${statusPill(r.status)}</td><td>${next(r, response.inventoryKnown)}</td></tr>`).join("")
        || `<tr><td colspan="6"><div class="empty"><b>Nothing matches</b>${emptyHint()}</div></td></tr>` : "";
      $("#card-view").innerHTML = st.layout === "cards" ? visible.map((r) => `<button type="button" class="icard mastery-card ${r.status === "mastered" ? "done" : ""}" data-uid="${esc(r.uid)}">
          ${r.image ? art(r.image, "lg") : ""}<span class="body">
            <span class="row"><span class="name grow">${esc(r.name)}</span>${r.masteryReq ? `<span class="pill">MR ${r.masteryReq}</span>` : ""}</span>
            <span class="muted">${esc(r.category)}</span>
            ${response.inventoryKnown && (r.parts || []).length ? `<span class="pips">${partPips(r.parts)}</span>` : ""}
            ${r.status === "unknown" ? "" : `<span class="row"><span class="bar thin grow ${r.status === "mastered" ? "" : "lotus"}"><i style="width:${(100 * r.rank / Math.max(1, r.maxRank)).toFixed(0)}%"></i></span>
              <span class="num muted">${r.rank}/${r.maxRank}</span></span>`}
            <span class="meta">${statusPill(r.status)}${r.owned ? `<span class="pill good">owned</span>` : ""}${r.vaulted ? `<span class="pill vaulted">vaulted</span>` : ""}</span>
            ${next(r, response.inventoryKnown) ? `<span class="muted">${next(r, response.inventoryKnown)}</span>` : ""}
          </span></button>`).join("") || `<div class="empty"><b>Nothing matches</b>${emptyHint()}</div>` : "";
      $("#more").innerHTML = rows.length > st.limit ? `<button id="moreBtn">Show ${fmt(Math.min(300, rows.length - st.limit))} more</button>` : "";
      const mb = $("#moreBtn");
      if (mb) mb.onclick = () => { st.limit += 300; draw(); };
    };
    draw();
    $("#resetEquipment").onclick = () => {
      st.cat = st.prime = st.maxMr = "";
      st.unvaulted = st.buildable = false;
      $("#cat").value = $("#prime").value = $("#mr").value = "";
      $("#unv").checked = $("#bld").checked = false;
      st.limit = defaults.limit;
      draw();
    };
    $("#q").oninput = (e) => { st.q = e.target.value; st.limit = 300; draw(); };
    for (const b of view.querySelectorAll("#status button")) {
      b.onclick = () => { st.status = b.dataset.v; st.limit = defaults.limit; for (const x of view.querySelectorAll("#status button")) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); } draw(); };
    }
    $("#order").onchange = e => { st.order = e.target.value; st.limit = defaults.limit; draw(); };
    $("#cat").onchange = (e) => { st.cat = e.target.value; draw(); };
    $("#mr").onchange = (e) => { st.maxMr = e.target.value; draw(); };
    $("#prime").onchange = (e) => { st.prime = e.target.value; draw(); };
    for (const b of view.querySelectorAll("#layout button")) {
      b.onclick = () => {
        st.layout = b.dataset.v;
        for (const x of view.querySelectorAll("#layout button")) {
          x.classList.toggle("on", x === b);
          x.setAttribute("aria-pressed", String(x === b));
        }
        draw();
      };
    }
    $("#unv").onchange = (e) => { st.unvaulted = e.target.checked; draw(); };
    $("#bld").onchange = (e) => { st.buildable = e.target.checked; draw(); };
    for (const t of view.querySelectorAll("[data-cat]")) {
      t.onclick = () => { st.cat = st.cat === t.dataset.cat ? "" : t.dataset.cat; $("#cat").value = st.cat; draw(); };
    }
    $("#results").onclick = (e) => { const item = e.target.closest("[data-uid]"); if (item) drawer.open(item.dataset.uid); };
  },
};
