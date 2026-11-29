// Foundry: what is building, and everything you could build with the parts you hold.

import { $, act, artUrl, api, art, countdown, esc, fmt, icon, statusPill } from "../lib.js";
import { ICON, gimg } from "../game.js";
import * as drawer from "../drawer.js";

import { orderedJobs } from "../foundry-queue.js";

const defaults = { q: "", cat: "", show: "buildable", kind: "", myMr: false };
const st = { ...defaults };
const KINDS = [["", "All"], ["gear", "Equipment"], ["craft", "Parts and gear"]];
const SHOW = [["buildable", "Requirements collected"], ["started", "Some requirements held"], ["missing", "Unmastered equipment"], ["", "Everything"]];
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
    const d = await api("foundry");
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
    let readyOnly = params.get("queue") === "ready";
    let limit = 60;
    // The low end of a badge band ("16-18") is the rank that is certain.
    const mr = app.state.masteryRank;
    view.innerHTML = `<div class="page">
      <div class="page-head"><div><h1>Foundry</h1></div></div>
      <section class="card foundry-queue">
        <div class="card-head"><h2>Build queue</h2><span class="grow"></span><label class="check"><input id="readyOnly" type="checkbox" ${readyOnly ? "checked" : ""}>Ready only</label></div>
        <div id="jobs"></div>
      </section>
      <div class="page-head"><div><h2>Recipe catalog</h2><p>Equipment part counts can include unbuilt blueprints. Check the in-game recipe for resource costs.</p></div></div>
      <div class="toolbar">
        <input type="search" id="q" placeholder="Search recipes" value="${esc(st.q)}" aria-label="Search recipes">
        <div class="seg" id="show">${SHOW.map(([v, l]) => `<button data-v="${v}" class="${st.show === v ? "on" : ""}">${l}</button>`).join("")}</div>
        <div class="seg" id="kind" title="Equipment gives mastery; parts and gear are modular parts (amps, zaws, kitguns...), ciphers, restores and the like">${KINDS.map(([v, l]) => `<button data-v="${v}" class="${st.kind === v ? "on" : ""}">${l}</button>`).join("")}</div>
        <select id="cat" aria-label="Category"><option value="">All categories</option>${cats.map((c) => `<option ${st.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        ${mr != null ? `<label class="check" title="Hide what needs a higher mastery rank than yours"><input type="checkbox" id="mymr" ${st.myMr ? "checked" : ""}>Within MR ${mr}</label>` : ""}
        <span class="count" id="cnt"></span>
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
        return `<section class="queue-group"><h3>${title} (${group.length})</h3><div class="list">${group.map(({ job, index }) =>
          `<div class="list-row">${art(job.image, "sm")}<div class="main">${job.known
            ? `<button type="button" class="item-link" data-uid="${esc(job.uid)}">${esc(job.name)}</button>`
            : esc(job.name)}</div>${key === "building" ? countdown(job.done, "Ready to collect") : ""}
            ${job.build && key !== "building" ? `<button type="button" data-claim="${index}">Mark collected</button>` : ""}</div>`).join("")}</div></section>`;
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
    const draw = () => {
      const q = st.q.toLowerCase();
      const rows = d.items.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!st.cat || r.category === st.cat) &&
        (st.kind === "" || (st.kind === "craft") === !!r.craft) &&
        (!st.myMr || mr == null || (r.masteryReq || 0) <= mr) &&
        (st.show === "" || (st.show === "buildable" && r.buildable) ||
          (st.show === "started" && r.have > 0 && !r.buildable) ||
          (st.show === "missing" && !r.craft && r.status !== "mastered")));
      $("#cnt").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "item" : "items"}`;
      $("#grid").innerHTML = rows.slice(0, limit).map((r) => `<div class="icard ${r.buildable ? "done" : ""}" ${r.craft ? `style="cursor:default"` : `data-uid="${esc(r.uid)}"`}>
          ${art(r.image, "lg")}
          <div class="body"><div class="row"><span class="name grow">${esc(r.name)}</span>${r.craft ? `<button class="ghost icon pin ${r.pinned ? "on" : ""}" data-pin="${esc(r.uid)}" title="${r.pinned ? "Unpin from the Overview" : "Pin to the Overview"}" style="padding:2px">${icon("star")}</button>` : ""}${r.masteryReq ? `<span class="mrreq" title="Needs mastery rank ${r.masteryReq}">${gimg(ICON.mastery, 14)}${r.masteryReq}</span>` : ""}</div>
            <div class="pips">${r.parts.map((p) => `<span class="pip ${p.have >= p.need ? "ok" : ""}" title="${esc(p.name)} - own ${fmt(p.have)} of ${fmt(p.need)}">
              ${p.image ? `<img alt="" src="${esc(artUrl(p.image, 24))}" onerror="this.remove()">` : p.have >= p.need ? icon("check") : ""}${!r.craft && p.have > 1 ? `<b>${p.have}</b>` : ""}</span>`).join("")}</div>
            <div class="meta"><span>${r.have}/${r.need} ${r.craft ? "needs met" : "parts"}</span>${r.craft
                ? `<span class="pill">${esc(r.category)}</span>${r.held ? `<span class="pill lotus">have ${fmt(r.held)}</span>` : ""}${r.quantity > 1 ? `<span class="faint">makes ${r.quantity}</span>` : ""}`
                : statusPill(r.status)}
              ${r.buildable && r.status !== "mastered" ? `<span class="pill good">${r.craft ? "needs met" : "parts collected"}</span>` : ""}${r.vaulted ? `<span class="pill vaulted">vaulted</span>` : ""}${r.craft ? `<a href="https://wiki.warframe.com/w/${encodeURIComponent(r.name.replace(/ /g, "_"))}" target="_blank" rel="noopener">Where to get</a>` : ""}</div>
          </div></div>`).join("") || `<div class="empty"><b>Nothing here</b>${st.show === "buildable" ? "No matching recipe has all listed requirements recorded." : "Try another filter."}</div>`;
      const more = $("#moreRecipes");
      more.hidden = rows.length <= limit;
      more.textContent = `Show ${fmt(Math.max(0, Math.min(60, rows.length - limit)))} more recipes`;
    };
    const filter = () => { limit = 60; draw(); };
    $("#moreRecipes").onclick = () => { limit += 60; draw(); };
    draw();
    $("#q").oninput = (e) => { st.q = e.target.value; filter(); };
    for (const b of view.querySelectorAll("#show button")) {
      b.onclick = () => { st.show = b.dataset.v; for (const x of view.querySelectorAll("#show button")) x.classList.toggle("on", x === b); filter(); };
    }
    $("#cat").onchange = (e) => { st.cat = e.target.value; filter(); };
    for (const b of view.querySelectorAll("#kind button")) {
      b.onclick = () => { st.kind = b.dataset.v; for (const x of view.querySelectorAll("#kind button")) x.classList.toggle("on", x === b); filter(); };
    }
    const my = $("#mymr");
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
    view.querySelector(".page").onclick = async (e) => {
      const button = e.target.closest("[data-claim]");
      if (button) {
        button.disabled = true;
        if (await act("foundry/built", d.pending[Number(button.dataset.claim)].build, "Collection recorded"))
          window.dispatchEvent(new CustomEvent("wfp:changed"));
        else button.disabled = false;
        return;
      }
      const card = e.target.closest("[data-uid]");
      if (card?.dataset.uid) drawer.open(card.dataset.uid);
    };
  },
};
