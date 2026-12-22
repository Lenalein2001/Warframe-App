// Fissures: what is open, which of your relics fit, and the ones you watch.

import { $, act, api, countdown, epoch, era, esc, fmt, icon } from "../lib.js";
import { factionTag, gimg, missionScene, relicIcon, tex } from "../game.js";
import { compareNames } from "../catalog-order.mjs";
import * as drawer from "../drawer.js";
import { activeMissions, hasFissureFilter, levelLabel, matchesFissure, missionKind, normalizeMission } from "../relic-locations.js";

const defaults = { order: "expiry", kind: "", tier: "", q: "", held: false };
const st = { ...defaults };
const KINDS = [["", "All modes"], ["normal", "Normal"], ["steel", "Steel Path"], ["storm", "Void Storms"]];
let version = 0, last, refresh, filterAccount, tracking;
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.profile?.fetched, s?.ready]);
const TIERS = ["Lith", "Meso", "Neo", "Axi", "Requiem", "Omnia"];

const sorts = [["expiry", "Ending soon"], ["level", "Lowest level"], ["mission", "Mission type"], ["tier", "Fissure tier"]];
const level = f => levelLabel(f) ? f.maxLevel : Infinity;
const tier = f => TIERS.includes(f.tier) ? TIERS.indexOf(f.tier) : Infinity;
function missionOrder(mode) {
  return (a, b) => {
    const order = mode === "level" ? level(a) - level(b)
      : mode === "mission" ? compareNames(normalizeMission(a.mission), normalizeMission(b.mission))
      : mode === "tier" ? tier(a) - tier(b) : 0;
    return order || epoch(a.expiry) - epoch(b.expiry) || compareNames(a.node, b.node);
  };
}

const matchesMode = (f, mode) => !mode || (mode === "storm" ? f.storm : mode === "steel" ? f.hard : !f.hard && !f.storm);

const copyFilter = (f = {}) => ({ missions: [...new Set((f?.missions || []).map(normalizeMission).filter(Boolean))].sort(),
  below: f?.below || 0, mode: f?.mode || "", tier: f?.tier || "" });
const sameFilter = (a, b) => JSON.stringify(copyFilter(a)) === JSON.stringify(copyFilter(b));
const selected = (value, label, current) => `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`;

function filterSummary(f) {
  if (!hasFissureFilter(f)) return "No saved filter";
  return [f.missions.join(" or "), f.below ? `Below level ${f.below}` : "", KINDS.find(([v]) => v && v === f.mode)?.[1], f.tier].filter(Boolean).join(" / ");
}

function mine(f, known) {
  const r = f.relics;
  const browse = `<a href="#relics?fit=${encodeURIComponent(f.tier)}&amp;scope=all">Browse compatible relics</a>`;
  if (!known || !r?.owned) return `<div class="mine none">${known ? "None held" : "Inventory unknown"}<br>${browse}</div>`;
  const b = r.best;
  return `<div class="mine">${b?.name ? `<button type="button" class="relic-name" data-relic="${esc(b.name)}">${esc(b.name)}</button><br>` : ""}
    <a href="#relics?fit=${encodeURIComponent(f.tier)}&amp;scope=owned">${fmt(r.owned)} compatible held</a></div>`;
}

export default {
  id: "fissures",
  title: "Fissures",
  icon: "fissures",
  onState(s) { if (refresh && last !== signature(s)) refresh(); },
  async render(view, params, app) {
    const seq = ++version, route = location.hash, account = app.state?.account?.key ?? null;
    if (filterAccount !== account) { Object.assign(st, defaults); filterAccount = account; tracking = null; }
    const live = () => app.active !== false && seq === version && location.hash === route && (app.state?.account?.key ?? null) === account;
    if (last !== signature(app.state)) view.innerHTML = '<p role="status">Loading selected inventory...</p>';
    last = signature(app.state); refresh = app.refresh;
    const renderRevision = tracking?.revision;
    const [data, settings] = await Promise.all([api("fissures"), api("settings")]);
    if (!live()) return;
    if (data.accountKey !== account) { last = ""; view.innerHTML = '<p role="status">Updating selected account...</p>'; return; }
    const selectedEra = TIERS.includes(params.get("era")) ? params.get("era") : "";
    const filters = selectedEra ? { ...defaults } : st;
    const saved = copyFilter(data.filter ?? settings.fissure_filter);
    if (!tracking || tracking.route !== route) {
      tracking = { route, saved, draft: copyFilter(saved), browse: Boolean(selectedEra), editorOpen: false, invalid: false, level: saved.below || "", saving: false, revision: 0 };
    } else if (!tracking.saving && renderRevision === tracking.revision) {
      const dirty = tracking.invalid || !sameFilter(tracking.saved, tracking.draft);
      tracking.saved = saved;
      if (!dirty) { tracking.draft = copyFilter(saved); tracking.level = saved.below || ""; }
    }
    const track = tracking;
    let notify = Boolean(settings.notify_fissures), savingNotify = false, notifyRevision = 0;
    const missionTypes = () => [...new Set(["Capture", "Exterminate", ...(data.missionTypes || data.fissures?.map(f => f.mission) || []),
      ...track.draft.missions, ...track.saved.missions].map(normalizeMission).filter(Boolean))].sort();
    const missionButtons = () => missionTypes().map(m => `<button type="button" class="ghost" data-mission="${esc(m)}" aria-pressed="false">${esc(m)}</button>`).join("");
    let watch = new Set(data.watch || []), savingWatch = false, watchRevision = 0;
    view.innerHTML = `<div class="page fissure-page">
      <div class="page-head"><div class="grow"><h1>Fissures</h1></div>
        <a class="btn ghost" href="#relics?scope=all">Relic catalog</a></div>
      ${selectedEra ? `<p>Showing missions that open ${esc(selectedEra)} relics. <a href="#fissures">Show every era</a></p>` : ""}
      <section class="card fissure-tracking" aria-label="Fissure tracking">
        <div class="row wrap spread"><h2>Fissure tracking</h2>
          <label class="check"><input type="checkbox" id="notify" ${notify ? "checked" : ""}> Notify me when a matching fissure appears</label>
        </div>
        <div class="fissure-saved"><span class="muted">Saved filter for all accounts</span> <strong data-saved-filter></strong></div>
        <p class="muted" data-alert-scope></p>
        <button type="button" class="ghost fissure-preset" data-fast-filter>Capture or Exterminate below 40</button>
        <details data-track-editor ${track.editorOpen ? "open" : ""}>
        <summary>Edit tracking filter <span class="muted" data-tracking-status role="status"></span></summary>
        <div class="fissure-editor">
        <span class="muted">Mission types (none selected means all)</span>
        <div class="fissure-chips" data-missions role="group" aria-label="Mission types">${missionButtons()}</div>
        <div class="row wrap fissure-fields">
          <label>Below level <input type="number" min="0" max="9999" step="1" data-below placeholder="Any" value="${esc(track.level)}" aria-describedby="fissure-level-hint"></label>
          <label>Mode <select data-track-mode>${KINDS.map(([v,l]) => selected(v,l,track.draft.mode)).join("")}</select></label>
          <label>Tier <select data-track-tier>${["", ...TIERS].map(t => selected(t,t || "All tiers",track.draft.tier)).join("")}</select></label>
        </div>
        <p class="muted" id="fissure-level-hint">The highest enemy level must be below this number. Leave blank or enter 0 for any level. Unknown levels are excluded when a limit is set. Node level estimates are marked.</p>
        <div class="row wrap">
          <button type="button" class="primary" data-save-tracking>Save filter</button>
          <button type="button" class="ghost" data-reset-tracking>Clear filters</button>
          <button type="button" class="ghost" data-discard-tracking>Undo changes</button>
        </div>
        </div></details>
      </section>
      <p class="muted" data-feed role="status"></p>
      <div class="catalog-tools fissure-tools">
        <label>Search<input type="search" data-search aria-label="Search fissure nodes and missions" placeholder="Node, planet or mission" value="${esc(filters.q)}"></label>
        <label data-browse-tier ${selectedEra ? "hidden" : ""}>Fissure tier <select id="tier">${["", ...TIERS].map(t=>`<option value="${t}" ${t===filters.tier?"selected":""}>${t || "All tiers"}</option>`).join("")}</select></label>
        <label>Sort by<select data-order>${sorts.map(([v,l]) => selected(v, l, filters.order)).join("")}</select></label>
      </div>
      <div class="toolbar catalog-scope">
        <button type="button" data-browse-fissures></button>
        <div class="seg" id="kind">${KINDS.map(([v, l]) => `<button data-v="${v}" aria-pressed="${filters.kind === v}" class="${filters.kind === v ? "on" : ""}">${l}</button>`).join("")}</div>
        <label class="check"><input type="checkbox" data-held ${filters.held && data.inventoryKnown ? "checked" : ""} ${data.inventoryKnown ? "" : "disabled"}>I have a relic</label>
        <span class="count" id="cnt" role="status"></span>
      </div>
      <div class="card flush" id="list"></div>
    </div>`;
    const el = s => view.querySelector(s);
    const preview = () => !track.browse && (track.editorOpen || track.invalid || hasFissureFilter(track.draft));
    const updateTracking = () => {
      const configured = hasFissureFilter(track.saved);
      const dirty = track.invalid || !sameFilter(track.draft, track.saved);
      el("[data-saved-filter]").textContent = configured ? filterSummary(track.saved) : "None";
      el("[data-alert-scope]").textContent = (configured
        ? "Alerts use the saved filter. Bell watches are kept for use if you remove the filter."
        : "Alerts use the bells below. Each bell watches a tier, mission type and mode.") +
        (dirty && !notify ? " Save or undo changes before turning on alerts." : "");
      el("[data-tracking-status]").textContent = track.saving ? "Saving..." : track.invalid ? "Enter a whole number from 0 to 9999." :
        dirty ? configured && !hasFissureFilter(track.draft) ? "Removing the filter restores bell-based alerts." : "Unsaved changes" : "";
      el("[data-save-tracking]").disabled = track.saving || savingNotify || !dirty || track.invalid;
      el("[data-save-tracking]").textContent = configured && !hasFissureFilter(track.draft) ? "Remove saved filter" : "Save filter";
      el("[data-reset-tracking]").disabled = track.saving || (!track.invalid && !hasFissureFilter(track.draft));
      el("[data-discard-tracking]").disabled = track.saving || !dirty;
      for (const selector of ["[data-below]", "[data-track-mode]", "[data-track-tier]", "[data-fast-filter]"]) el(selector).disabled = track.saving;
      if (String(el("[data-below]").value) !== String(track.level)) el("[data-below]").value = track.level;
      el("[data-below]").setAttribute?.("aria-invalid", String(track.invalid));
      el("[data-track-mode]").value = track.draft.mode;
      el("[data-track-tier]").value = track.draft.tier;
      for (const btn of view.querySelectorAll("[data-mission]")) {
        const on = track.draft.missions.includes(btn.dataset.mission);
        btn.classList.toggle("on", on);
        btn.setAttribute("aria-pressed", String(on));
        btn.disabled = track.saving;
      }
      const browse = el("[data-browse-fissures]");
      browse.hidden = !track.editorOpen && !hasFissureFilter(track.draft) && !track.invalid;
      browse.textContent = track.browse ? "Show matches" : "Browse all";
      el("#kind").hidden = preview();
      el("[data-browse-tier]").hidden = Boolean(selectedEra) || preview();
      el("#notify").checked = notify;
      el("#notify").disabled = savingNotify || track.saving || (dirty && !notify);
    };
    let activeCount;
    const draw = (d) => {
      const active = activeMissions(d, selectedEra);
      activeCount = active.length;
      const q = filters.q.trim().toLowerCase();
      const candidates = active.filter(f => (!filters.held || !d.inventoryKnown || f.relics?.owned > 0) &&
        (!q || [f.node, f.mission].some(v => v?.toLowerCase().includes(q))));
      const rows = candidates.filter(f => preview() ? !track.invalid && matchesFissure(f, track.draft)
        : matchesMode(f, filters.kind) && (!filters.tier || f.tier === filters.tier));
      rows.sort(missionOrder(filters.order));
      const uncapped = { ...track.draft, below: 0 };
      const unknown = preview() && !track.invalid && track.draft.below
        ? candidates.filter(f => !levelLabel(f) && matchesFissure(f, uncapped)).length : 0;
      const feed = view.querySelector("[data-feed]");
      feed.textContent = !d.available ? "Fissure schedule unavailable." : d.error ? "Showing the last available fissure schedule." : "";
      if (unknown) feed.textContent += ` ${unknown} ${unknown === 1 ? "mission hidden because its level is" : "missions hidden because their levels are"} unknown.`;
      feed.hidden = !feed.textContent;
      $("#cnt").textContent = d.available ? `${rows.length} ${preview() ? "matching" : "open"}` : "";
      $("#list").innerHTML = rows.map((f) => `<div class="fis">
          <div class="tier">${gimg(relicIcon(f.tier), 30)}${era(f.tier)}</div>
          <div class="what">${missionScene(f.mission) ? `<img class="scene" alt="" loading="lazy" decoding="async" src="${esc(tex(missionScene(f.mission), 54))}" onerror="this.remove()">` : ""}
            <div><div class="mission">${esc(f.node)}</div><div class="node">${esc(f.mission)} - ${missionKind(f)}</div>
            <div class="node">${esc(levelLabel(f) || "Level unknown")}${hasFissureFilter(track.saved) && matchesFissure(f, track.saved) ? ' <span class="fissure-tracked">Tracked</span>' : ""}</div></div></div>
          <div class="fissure-faction">${factionTag(f.enemy, 20)}</div>
          <div class="num"><small>Ends in</small>${countdown(f.expiry, "ending")}</div>
          ${mine(f, d.inventoryKnown)}
          <button type="button" class="ghost icon watch ${watch.has(f.watch) ? "on" : ""}" aria-pressed="${watch.has(f.watch)}" ${savingWatch ? "disabled" : ""} data-watch="${esc(f.watch)}" aria-label="Watch ${esc(f.tier)} ${esc(f.mission)} - ${missionKind(f)}" title="Watch ${esc(f.tier)} ${esc(f.mission)} - ${missionKind(f)}">${icon("bell")}</button>
        </div>`).join("") || (d.available ? `<p class="empty">${track.invalid && preview() ? "Enter a valid level limit." : "No active missions match these filters."}</p>` : "");
    };
    const renderPreview = () => { updateTracking(); draw(data); };
    const edit = () => { track.browse = false; renderPreview(); };
    const useDraft = f => { track.draft = copyFilter(f); track.level = track.draft.below || ""; track.invalid = false; edit(); };
    el("[data-missions]").onclick = e => {
      const b = e.target.closest("[data-mission]");
      if (!b || track.saving || !live()) return;
      const m = b.dataset.mission;
      track.draft.missions = track.draft.missions.includes(m) ? track.draft.missions.filter(x => x !== m) : [...track.draft.missions, m].sort();
      edit();
    };
    el("[data-track-editor]").ontoggle = e => {
      if (!live() || track.editorOpen === e.target.open) return;
      track.editorOpen = e.target.open;
      if (track.editorOpen) track.browse = false;
      renderPreview();
    };
    el("[data-fast-filter]").onclick = () => {
      if (track.saving || !live()) return;
      track.editorOpen = true;
      el("[data-track-editor]").open = true;
      useDraft({ missions: ["Capture", "Exterminate"], below: 40 });
    };
    el("[data-below]").oninput = e => {
      if (track.saving || !live()) return;
      track.level = e.target.value;
      const n = Number(track.level);
      track.invalid = Boolean(e.target.validity?.badInput) || !Number.isInteger(n) || n < 0 || n > 9999;
      if (!track.invalid) track.draft.below = n;
      edit();
    };
    el("[data-track-mode]").onchange = e => { if (!track.saving && live()) { track.draft.mode = e.target.value; edit(); } };
    el("[data-track-tier]").onchange = e => { if (!track.saving && live()) { track.draft.tier = e.target.value; edit(); } };
    el("[data-reset-tracking]").onclick = () => { if (!track.saving && live()) useDraft({}); };
    el("[data-discard-tracking]").onclick = () => { if (!track.saving && live()) useDraft(track.saved); };
    el("[data-browse-fissures]").onclick = () => { track.browse = !track.browse; renderPreview(); };
    el("[data-save-tracking]").onclick = async () => {
      if (!live() || track.saving || savingNotify || track.invalid || sameFilter(track.draft, track.saved)) return;
      const next = copyFilter(track.draft);
      track.saving = true;
      track.revision++;
      updateTracking();
      const ok = await act("settings", { fissure_filter: next }, "Saved fissure filter");
      track.saving = false;
      track.revision++;
      if (ok) { track.saved = next; track.editorOpen = false; }
      if (live()) {
        if (ok) {
          const editor = el("[data-track-editor]");
          editor.open = false;
          editor.querySelector("summary")?.focus?.();
        }
        renderPreview();
      }
      else if (tracking === track && filterAccount === account) refresh?.();
    };
    renderPreview();
    const seg = (id, key) => {
      for (const b of view.querySelectorAll(`#${id} button`)) {
        b.onclick = () => { filters[key] = b.dataset.v; for (const x of view.querySelectorAll(`#${id} button`)) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); } draw(data); };
      }
    };
    seg("kind", "kind");
    el("[data-order]").onchange = e => { filters.order = e.target.value; draw(data); };
    view.querySelector("[data-search]").oninput = e => { filters.q = e.target.value; draw(data); };
    view.querySelector("[data-held]").onchange = e => { filters.held = e.target.checked; draw(data); };
    $("#tier").onchange = e => { filters.tier = e.target.value; draw(data); };
    $("#list").onclick = async (e) => {
      const w = e.target.closest("[data-watch]");
      if (w) {
        if (savingWatch || !live()) return;
        const key = w.dataset.watch;
        const previous = new Set(watch);
        savingWatch = true;
        watchRevision++;
        watch.has(key) ? watch.delete(key) : watch.add(key);
        for (const btn of view.querySelectorAll("[data-watch]")) btn.disabled = true;
        const message = hasFissureFilter(track.saved)
          ? (watch.has(key) ? "Bell saved. Alerts still use your filter." : "Bell removed. Alerts still use your filter.")
          : (watch.has(key) ? "Watching" : "Stopped watching");
        const ok = await act("settings", { fissure_watch: [...watch] }, message);
        if (!live()) return;
        savingWatch = false;
        watchRevision++;
        if (!ok) watch = previous;
        for (const btn of view.querySelectorAll("[data-watch]")) {
          btn.disabled = false;
          btn.setAttribute("aria-pressed", String(watch.has(btn.dataset.watch)));
          btn.classList.toggle("on", watch.has(btn.dataset.watch));
        }
        return;
      }
      const r = e.target.closest("[data-relic]");
      if (r && r.dataset.relic) drawer.openRelic(r.dataset.relic);
    };
    $("#notify").onchange = async e => {
      if (!live() || savingNotify || track.saving || (!notify && (track.invalid || !sameFilter(track.draft, track.saved)))) return;
      const box = e.target, next = box.checked;
      savingNotify = true; notifyRevision++;
      notify = next; updateTracking();
      const ok = await act("settings", { notify_fissures: next }, next ? "Notifications on" : "Notifications off");
      if (!live()) return;
      if (!ok) notify = !next;
      savingNotify = false; notifyRevision++;
      updateTracking();
    };
    app.every(() => { if (live() && activeMissions(data, selectedEra).length !== activeCount) draw(data); }, 1000);
    app.every(async () => {
      const revision = watchRevision, trackingRevision = track.revision, alertsRevision = notifyRevision;
      const [d, s] = await Promise.all([api("fissures").catch(() => null), api("settings").catch(() => null)]);
      if (!live()) return;
      if (d && d.accountKey !== account) { last = ""; app.refresh(); return; }
      if (d && !savingWatch && revision === watchRevision) watch = new Set(d.watch || []);
      const oldTypes = missionTypes().join("|");
      if (d && !track.saving && trackingRevision === track.revision) {
        const dirty = track.invalid || !sameFilter(track.saved, track.draft);
        track.saved = copyFilter(d.filter ?? s?.fissure_filter ?? track.saved);
        if (!dirty) { track.draft = copyFilter(track.saved); track.level = track.saved.below || ""; }
      }
      if (s && !savingNotify && alertsRevision === notifyRevision) notify = Boolean(s.notify_fissures);
      Object.assign(data, d || { error: true }); draw(data);
      if (oldTypes !== missionTypes().join("|")) el("[data-missions]").innerHTML = missionButtons();
      updateTracking();
    }, 60000);
  },
};
