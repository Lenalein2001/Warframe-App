// Foundry: what is building, and everything you could build with the parts you hold.

import { $, act, ago, artUrl, api, art, countdown, esc, fmt, icon, statusPill } from "../lib.js";
import { ICON, gimg } from "../game.js";
import { catalogOrder } from "../catalog-order.mjs";
import * as drawer from "../drawer.js";

import { orderedJobs } from "../foundry-queue.js";

const defaults = { order: "name", q: "", cat: "", show: "buildable", kind: "", myMr: false };
const st = { ...defaults };
const KINDS = [["", "All"], ["gear", "Equipment"], ["craft", "Parts and gear"]];
const SHOW = [["buildable", "All requirements held"], ["started", "In progress"], ["missing", "Not mastered"], ["", "Everything"]];
const inventoryState = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig, s?.ready]);
let shownInventory, shownAccount, refreshFoundry;
let renderVersion = 0;

export default {
  id: "foundry",
  title: "Foundry",
  icon: "foundry",
  onState(state) {
    if (refreshFoundry && shownInventory !== inventoryState(state)) refreshFoundry();
  },
  async render(view, params, app) {
    const version = ++renderVersion;
    let route = location.hash;
    const account = app.state?.account?.key ?? null;
    const waiting = '<p class="muted" role="status">Updating selected account...</p>';
    if (shownAccount !== undefined && shownAccount !== account) {
      view.innerHTML = waiting;
      Object.assign(st, defaults);
    }
    shownAccount = account;
    shownInventory = inventoryState(app.state);
    refreshFoundry = app.refresh;
    const d = await api("foundry?actions=0");
    if (app.active === false || version !== renderVersion || route !== location.hash) return;
    if (!d.loading && (d.accountKey !== account || account !== (app.state?.account?.key ?? null))) {
      shownInventory = "";
      view.innerHTML = waiting;
      return;
    }
    if (d.loading) {
      view.innerHTML = '<p role="status">Downloading game data...</p>';
      setTimeout(() => { if (version === renderVersion && route === location.hash) app.refresh(); }, 2500);
      return;
    }
    const cats = [...new Set(d.items.map((r) => r.category))].sort();
    if (!cats.includes(st.cat)) st.cat = "";
    const known = d.inventoryKnown === true;
    const orders = [["name", "Name"], ["mr", "Lowest MR"], ...(known ? [["progress", "Fewest missing"]] : [])];
    const order = () => known || st.order !== "progress" ? st.order : "name";
    const show = known ? SHOW : SHOW.filter(([v]) => v === "" || (v === "missing" && d.masteryKnown));
    const progress = () => show.some(([v]) => v === st.show) ? st.show : "";
    let readyOnly = params.get("queue") === "ready";
    let limit = 60;
    // The low end of a badge band ("16-18") is the rank that is certain.
    const mr = app.state.masteryRank;
    view.innerHTML = `<div class="page foundry-page">
      <div class="page-head"><div><h1>Foundry</h1></div></div>
      <section class="card foundry-queue">
        <div class="card-head"><h2>Build queue</h2><span class="grow"></span><label class="check"><input id="readyOnly" type="checkbox" ${readyOnly ? "checked" : ""}>Ready only</label></div>
        <p class="queue-note">Collect finished builds in Warframe. The next inventory sync updates this queue.</p>
        <div id="jobs"></div>
        ${d.synced ? `<small class="queue-sync">Inventory synced ${ago(d.synced)}</small>` : ""}
      </section>
      <div class="page-head"><div><h2>Recipe catalog</h2><p>${known ? "Parts can include unbuilt blueprints. Check resource costs in Warframe." : "Recipe progress will return after a complete inventory sync."}</p></div></div>
      <div class="catalog-tools foundry-tools">
        <label>Search<input type="search" id="q" placeholder="Recipe name" value="${esc(st.q)}" aria-label="Search recipes"></label>
        <label>Category<select id="cat"><option value="">All categories</option>${cats.map(c => `<option${st.cat === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
        <label>Progress<select id="show">${show.map(([v,l]) => `<option value="${v}"${progress() === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Sort by<select id="order">${orders.map(([v,l]) => `<option value="${v}"${order() === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <div class="toolbar catalog-scope">
        <div class="seg" id="kind" role="group" aria-label="Recipe type">${KINDS.map(([v, l]) => `<button data-v="${v}" aria-pressed="${st.kind === v}" class="${st.kind === v ? "on" : ""}">${l}</button>`).join("")}</div>
        ${mr != null ? `<label class="check" title="Hide what needs a higher mastery rank than yours"><input type="checkbox" id="mymr" ${st.myMr ? "checked" : ""}>Within MR ${mr}</label>` : ""}
        <button type="button" class="ghost" id="clearRecipes">Clear filters</button>
        <span class="count" id="cnt" role="status"></span>
      </div>
      <div class="cards" id="grid"></div><button type="button" id="moreRecipes" hidden>Show more recipes</button></div>`;
    let nextFinish = Infinity;
    const drawQueue = () => {
      const jobs = orderedJobs(d.pending);
      nextFinish = jobs.find(entry => entry.state === "building")?.job.done ?? Infinity;
      const sections = [["ready", "Ready to collect"], ["building", "Building"], ["untimed", "Timer unknown"]];
      $("#jobs").innerHTML = sections.map(([key, title]) => {
        const group = jobs.filter(entry => entry.state === key);
        if (!group.length || readyOnly && key !== "ready") return "";
        return `<section class="queue-group"><h3>${title} (${group.length})</h3><div class="list">${group.map(({ job }) =>
          `<div class="list-row">${job.image ? art(job.image, "sm") : ""}<div class="main">${job.known
            ? `<button type="button" class="item-link" data-uid="${esc(job.uid)}">${esc(job.name)}</button>`
            : esc(job.name)}</div>${key === "building" ? countdown(job.done, "Ready to collect") : ""}</div>`).join("")}</div></section>`;
      }).join("") || `<p class="muted">${!d.foundryKnown && !jobs.length ? "Foundry queue unavailable in the current inventory." : readyOnly && jobs.length ? "No builds with a confirmed finish time are ready." : "No queued builds."}</p>`;
    };
    drawQueue();
    $("#readyOnly").onchange = e => {
      readyOnly = e.target.checked;
      route = readyOnly ? "#foundry?queue=ready" : "#foundry";
      history.replaceState(null, "", route);
      drawQueue();
    };
    if (Number.isFinite(nextFinish)) app.every(() => {
      if (version === renderVersion && route === location.hash && Date.now() / 1000 >= nextFinish) drawQueue();
    }, 1000);
    let sorted, lastOrder;
    const draw = () => {
      if (lastOrder !== order()) {
        lastOrder = order();
        sorted = [...d.items].sort(catalogOrder(lastOrder));
      }
      const q = st.q.trim().toLowerCase();
      const selected = progress();
      $("#clearRecipes").disabled = !(st.q || st.cat || selected || st.kind || (mr != null && st.myMr));
      const rows = sorted.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!st.cat || r.category === st.cat) &&
        (st.kind === "" || (st.kind === "craft") === !!r.craft) &&
        (!st.myMr || mr == null || (r.masteryReq || 0) <= mr) &&
        (selected === "" || (selected === "buildable" && r.buildable) ||
          (selected === "started" && r.have > 0 && !r.buildable) ||
          (selected === "missing" && !r.craft && r.status !== "mastered")));
      $("#cnt").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "item" : "items"}`;
      $("#grid").innerHTML = rows.slice(0, limit).map((r) => `<div class="icard ${known && r.buildable ? "done" : ""}" ${r.craft ? `style="cursor:default"` : `data-uid="${esc(r.uid)}"`}>
          ${art(r.image, "lg")}
          <div class="body"><div class="row"><span class="name grow">${r.craft ? esc(r.name) : `<button type="button" class="item-link" data-uid="${esc(r.uid)}">${esc(r.name)}</button>`}</span>${r.craft ? `<button class="ghost icon pin ${r.pinned ? "on" : ""}" data-pin="${esc(r.uid)}" title="${r.pinned ? "Unpin from the Overview" : "Pin to the Overview"}" style="padding:2px">${icon("star")}</button>` : ""}${r.masteryReq ? `<span class="mrreq" title="Needs mastery rank ${r.masteryReq}">${gimg(ICON.mastery, 14)}${r.masteryReq}</span>` : ""}</div>
            <div class="pips">${r.parts.map((p) => `<span class="pip ${known && p.have >= p.need ? "ok" : ""}" title="${esc(p.name)} - ${known ? `own ${fmt(p.have)} of ${fmt(p.need)}` : `need ${fmt(p.need)}`}">
              ${p.image ? `<img alt="" src="${esc(artUrl(p.image, 24))}" onerror="this.remove()">` : known && p.have >= p.need ? icon("check") : ""}${known && !r.craft && p.have > 1 ? `<b>${p.have}</b>` : ""}</span>`).join("")}</div>
            <div class="meta"><span>${!known ? "Awaiting inventory" : r.need ? `${r.have}/${r.need} ${r.craft ? "needs met" : "parts"}` : "Requirements unavailable"}</span>${r.craft
                ? `<span class="pill">${esc(r.category)}</span>${known && r.held ? `<span class="pill lotus">have ${fmt(r.held)}</span>` : ""}${r.quantity > 1 ? `<span class="faint">makes ${r.quantity}</span>` : ""}`
                : statusPill(r.status)}
              ${known && r.buildable && r.status !== "mastered" ? `<span class="pill good">${r.craft ? "needs met" : "parts collected"}</span>` : ""}${r.vaulted ? `<span class="pill vaulted">vaulted</span>` : ""}${r.craft ? `<a href="https://wiki.warframe.com/w/${encodeURIComponent(r.name.replace(/ /g, "_"))}" target="_blank" rel="noopener">Where to get</a>` : ""}</div>
          </div></div>`).join("") || `<div class="empty"><b>No matching recipes</b>${selected === "buildable" ? "Clear filters to include recipes with missing requirements." : "Try another search or category."}</div>`;
      const more = $("#moreRecipes");
      more.hidden = rows.length <= limit;
      more.textContent = `Show ${fmt(Math.max(0, Math.min(60, rows.length - limit)))} more recipes`;
    };
    const filter = () => { limit = 60; draw(); };
    $("#moreRecipes").onclick = () => { limit += 60; draw(); };
    draw();
    $("#q").oninput = (e) => { st.q = e.target.value; filter(); };
    $("#show").onchange = e => { st.show = e.target.value; filter(); };
    $("#order").onchange = e => { st.order = e.target.value; filter(); };
    $("#cat").onchange = (e) => { st.cat = e.target.value; filter(); };
    const my = $("#mymr");
    const kinds = view.querySelectorAll("#kind button");
    const setKind = value => {
      st.kind = value;
      for (const button of kinds) {
        const selected = button.dataset.v === value;
        button.classList.toggle("on", selected);
        button.setAttribute("aria-pressed", String(selected));
      }
      filter();
    };
    for (const button of kinds) button.onclick = () => setKind(button.dataset.v);
    $("#clearRecipes").onclick = () => {
      $("#q").value = st.q = "";
      $("#cat").value = st.cat = "";
      $("#show").value = st.show = "";
      st.myMr = false;
      if (my) my.checked = false;
      setKind("");
      $("#q").focus();
    };
    if (my) my.onchange = (e) => { st.myMr = e.target.checked; filter(); };
    $("#grid").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-pin]");
      if (!b) return;
      e.stopPropagation();
      const row = d.items.find((r) => r.uid === b.dataset.pin);
      if (!row) return;
      const saved = await act("manual/pin", { accountKey: d.accountKey, uid: row.uid, pinned: !row.pinned },
        row.pinned ? "Unpinned" : "Pinned to the Overview");
      if (saved && version === renderVersion && route === location.hash && account === app.state.account?.key) {
        row.pinned = !row.pinned;
        draw();
      }
    });
    view.querySelector(".page").onclick = (e) => {
      const card = e.target.closest("[data-uid]");
      if (card?.dataset.uid) drawer.open(card.dataset.uid);
    };
  },
};
