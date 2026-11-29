// Fissures: what is open, which of your relics fit, and the ones you watch.

import { $, act, api, countdown, era, esc, fmt, icon } from "../lib.js";
import { factionTag, gimg, missionScene, relicIcon, tex } from "../game.js";
import * as drawer from "../drawer.js";
import { activeMissions, missionKind } from "../relic-locations.js";

const st = { kind: "", tier: "" };
const KINDS = [["", "All modes"], ["normal", "Normal"], ["steel", "Steel Path"], ["storm", "Void Storms"]];
let version = 0, last, refresh;
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig, s?.ready]);
const TIERS = ["Lith", "Meso", "Neo", "Axi", "Requiem", "Omnia"];

const kindOf = (f) => (f.storm ? "storm" : f.hard ? "steel" : "normal");

function mine(f, known) {
  const r = f.relics;
  const browse = `<a href="#relics?fit=${encodeURIComponent(f.tier)}&amp;scope=all">Browse compatible relics</a>`;
  if (!r || !r.owned) return `<div class="mine none">${known ? "None held" : "Inventory unknown"}<br>${browse}</div>`;
  const b = r.best;
  return `<div class="mine"><button type="button" class="relic-name" data-relic="${esc(b?.name || "")}">${esc(b?.name || "")}</button>
    <span class="muted"> - ${fmt(r.owned)} compatible held</span><br>${browse}</div>`;
}

export default {
  id: "fissures",
  title: "Fissures",
  icon: "fissures",
  onState(s) { if (refresh && last !== signature(s)) refresh(); },
  async render(view, params, app) {
    const seq = ++version, route = location.hash, account = app.state?.account?.key ?? null;
    const live = () => app.active !== false && seq === version && location.hash === route && (app.state?.account?.key ?? null) === account;
    if (last !== signature(app.state)) view.innerHTML = '<p role="status">Loading selected inventory...</p>';
    last = signature(app.state); refresh = app.refresh;
    const [data, settings] = await Promise.all([api("fissures"), api("settings")]);
    if (!live()) return;
    if (data.accountKey !== account) { last = ""; view.innerHTML = '<p role="status">Updating selected account...</p>'; return; }
    const selectedEra = TIERS.includes(params.get("era")) ? params.get("era") : "";
    const filters = selectedEra ? { kind: "", tier: "" } : st;
    let watch = new Set(data.watch || []);
    view.innerHTML = `<div class="page">
      <div class="page-head"><div class="grow"><h1>Fissures</h1><p>Active missions and the relics you can bring.</p></div>
        <a class="btn ghost" href="#relics">Relic catalog</a></div>
      ${selectedEra ? `<p>Showing missions that open ${esc(selectedEra)} relics. <a href="#fissures">Show every era</a></p>` : ""}
      <p class="muted" data-feed role="status"></p>
      <div class="toolbar">
        <div class="seg" id="kind">${KINDS.map(([v, l]) => `<button data-v="${v}" aria-pressed="${filters.kind === v}" class="${filters.kind === v ? "on" : ""}">${l}</button>`).join("")}</div>
        <label ${selectedEra ? "hidden" : ""}>Fissure tier <select id="tier">${["", ...TIERS].map(t=>`<option value="${t}" ${t===filters.tier?"selected":""}>${t || "All tiers"}</option>`).join("")}</select></label>
        <span class="count" id="cnt"></span>
      </div>
      <div class="card flush" id="list"></div>
      <details class="more"><summary>Fissure alerts</summary><label class="check"><input type="checkbox" id="notify" ${settings.notify_fissures ? "checked" : ""}>
        Notify me when a watched fissure appears</label><p class="muted">The bell saves the tier, mission type and mode for future rotations.</p></details>
    </div>`;
    let activeCount;
    const draw = (d) => {
      const active = activeMissions(d, selectedEra);
      activeCount = active.length;
      const rows = active.filter(f => (!filters.kind || kindOf(f) === filters.kind) && (!filters.tier || f.tier === filters.tier));
      const feed = view.querySelector("[data-feed]");
      feed.textContent = !d.available ? "Fissure schedule unavailable." : d.error ? "Showing the last available fissure schedule." : "";
      feed.hidden = !feed.textContent;
      $("#cnt").textContent = `${rows.length} open`;
      $("#list").innerHTML = rows.map((f) => `<div class="fis">
          <div class="tier">${gimg(relicIcon(f.tier), 30)}${era(f.tier)}</div>
          <div class="what">${missionScene(f.mission) ? `<img class="scene" alt="" loading="lazy" decoding="async" src="${esc(tex(missionScene(f.mission), 54))}" onerror="this.remove()">` : ""}
            <div><div class="mission">${esc(f.node)}</div><div class="node">${esc(f.mission)} - ${missionKind(f)}</div></div></div>
          <div>${factionTag(f.enemy, 20)}</div>
          <div class="num">${countdown(f.expiry, "ending")}</div>
          ${mine(f, d.inventoryKnown)}
          <button type="button" class="ghost icon watch ${watch.has(f.watch) ? "on" : ""}" aria-pressed="${watch.has(f.watch)}" data-watch="${esc(f.watch)}" title="Watch ${esc(f.tier)} ${esc(f.mission)} - ${missionKind(f)}">${icon("bell")}</button>
        </div>`).join("") || (d.available ? '<p class="empty">No active missions match these filters.</p>' : "");
    };
    draw(data);
    const seg = (id, key) => {
      for (const b of view.querySelectorAll(`#${id} button`)) {
        b.onclick = () => { filters[key] = b.dataset.v; for (const x of view.querySelectorAll(`#${id} button`)) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); } draw(data); };
      }
    };
    seg("kind", "kind");
    $("#tier").onchange = e => { filters.tier = e.target.value; draw(data); };
    $("#list").onclick = async (e) => {
      const w = e.target.closest("[data-watch]");
      if (w) {
        const key = w.dataset.watch;
        watch.has(key) ? watch.delete(key) : watch.add(key);
        const ok = await act("settings", { fissure_watch: [...watch] }, watch.has(key) ? "Watching" : "Stopped watching");
        if (!live()) return;
        if (!ok) watch = new Set(data.watch || []);
        draw(data);
        return;
      }
      const r = e.target.closest("[data-relic]");
      if (r && r.dataset.relic) drawer.openRelic(r.dataset.relic);
    };
    $("#notify").onchange = (e) => act("settings", { notify_fissures: e.target.checked }, e.target.checked ? "Notifications on" : "Notifications off");
    app.every(() => { if (live() && activeMissions(data, selectedEra).length !== activeCount) draw(data); }, 1000);
    app.every(async () => {
      const d = await api("fissures").catch(() => null);
      if (!live()) return;
      if (d && d.accountKey !== account) { last = ""; app.refresh(); return; }
      Object.assign(data, d || { error: true }); draw(data);
    }, 60000);
  },
};
