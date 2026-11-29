import { api, art, countdown, era, esc, fmt, plat } from "../lib.js";
import { activeMissions, missionKind, sourceLabel } from "../relic-locations.js";
import * as drawer from "../drawer.js";

const defaults = { owned: true, era: "", q: "", sort: "need", unvaulted: false, open: false };
const catalogFilters = { ...defaults };
let fitFilters;
const eras = ["Lith", "Meso", "Neo", "Axi", "Requiem"];
const option = (value, text, current) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(text)}</option>`;
let version = 0, last, refresh, filterAccount;
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.profile?.fetched, s?.ready]);

function farmLocation(r, coverage) {
  const d = r.source;
  if (!d) return r.vaulted ? "Vaulted - check limited sources" : coverage?.available < coverage?.total ? "No source in the loaded tables" : "No listed drop source";
  const chance = d.chance == null ? "" : d.enemyDropChance == null ? `${d.chance}% per reward roll` : `${d.chance}% of a ${d.enemyDropChance}% enemy drop`;
  return `${esc(sourceLabel(d))}${chance ? `<small>${esc(chance)}</small>` : ""}${r.sourceCount > 1 ? `<button type="button" class="route-link" data-sources="${esc(r.name)}">All ${fmt(r.sourceCount)} drop sources</button>` : ""}`;
}

function opening(era, matches, available) {
  const f = matches[0];
  if (!f) return available ? "No matching mission" : "Schedule unavailable";
  return `${esc(f.node)} - ${esc(f.mission || "Mission")}<small>${missionKind(f)} / ends in ${countdown(f.expiry, "ending")}</small>
    <a class="route-link" href="#fissures?era=${encodeURIComponent(era)}">${matches.length === 1 ? "View fissure" : `View all ${fmt(matches.length)} fissures`}</a>`;
}

export default {
  id: "relics", title: "Relics", icon: "relics",
  onState(s) { if (refresh && signature(s) !== last) refresh(); },
  async render(view, params, app) {
    const seq = ++version, route = location.hash, account = app.state?.account?.key ?? null;
    if (filterAccount !== account) {
      Object.assign(catalogFilters, defaults); fitFilters = null; filterAccount = account;
    }
    const linkedEra = params.get("fit");
    if (!linkedEra) fitFilters = null;
    else if (fitFilters?.fit !== linkedEra) fitFilters = { ...defaults, fit: linkedEra };
    const st = fitFilters || catalogFilters;
    const live = () => app.active !== false && seq === version && route === location.hash && account === (app.state?.account?.key ?? null);
    const next = signature(app.state);
    if (last !== next) view.innerHTML = '<p class="muted" role="status">Loading selected inventory...</p>';
    last = next; refresh = app.refresh;
    const owned = params.has("scope") ? params.get("scope") === "owned" : st.owned;
    const data = await api("relics/guide" + (owned ? "?owned=1" : ""));
    if (!live()) return;
    if (data.accountKey !== account) { last = ""; view.innerHTML = '<p role="status">Updating selected account...</p>'; return; }
    const known = data.inventoryKnown === true;
    let rotation = data.rotation, limit = 48;
    let selectedEra = [...eras, "Omnia"].includes(linkedEra) ? linkedEra : st.era;
    view.innerHTML = `<div class="page relic-page"><div class="page-head"><div class="grow"><h1>Relics</h1></div>
      <a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      <div class="toolbar"><input type="search" data-search aria-label="Search relics and rewards" placeholder="Relic or reward" value="${esc(st.q)}">
      <label>Era <select data-era>${[["","All eras"], ...eras.map(e => [e,e]), ["Omnia","Omnia-compatible"]].map(([v,t])=>option(v,t,selectedEra)).join("")}</select></label>
      <label>Sort <select data-sort>${[...(known ? [["need","Needed drops"]] : []),["ev","Radiant value"],["name","Name"]].map(([v,t])=>option(v,t,!known && st.sort === "need" ? "name" : st.sort)).join("")}</select></label></div>
      <div class="toolbar"><label class="check"><input data-owned type="checkbox"${owned && known ? " checked" : ""}${known ? "" : " disabled"}>Only mine</label>
      <label class="check"><input data-open type="checkbox"${st.open ? " checked" : ""}>Active fissure</label>
      <label class="check"><input data-unvaulted type="checkbox"${st.unvaulted ? " checked" : ""}>Unvaulted</label><span class="count" data-count role="status"></span></div>
      ${known ? "" : '<p class="muted" role="status">Browsing the catalog. Owned relics and needed rewards appear after an inventory sync.</p>'}
      <p class="muted" data-feed></p><div class="relic-guide" data-list></div><button type="button" class="ghost" data-more>Show more</button></div>`;
    const el = s => view.querySelector(s);
    let missionKey;
    const draw = (scheduleOnly = false) => {
      const missions = activeMissions(rotation);
      missionKey = missions.map(f => f.id || f.node + f.expiry).join("|");
      const byEra = new Map(eras.map(e => [e, missions.filter(f => f.eras.includes(e))]));
      const feed = el("[data-feed]");
      feed.textContent = !rotation?.available ? "Fissure schedule unavailable." : rotation.error ? "Showing the last available fissure schedule." : "";
      feed.hidden = !feed.textContent;
      if (scheduleOnly && !st.open) {
        for (const cell of view.querySelectorAll("[data-opening]")) {
          cell.innerHTML = opening(cell.dataset.opening, byEra.get(cell.dataset.opening) || [], rotation?.available);
        }
        return;
      }
      const q = st.q.trim().toLowerCase();
      const rows = data.relics.filter(r => (!selectedEra || (selectedEra === "Omnia" ? ["Lith","Meso","Neo","Axi"].includes(r.era) : r.era === selectedEra)) &&
        (!st.unvaulted || !r.vaulted) && (!st.open || byEra.get(r.era)?.length) &&
        (!q || [r.name, ...r.rewards.map(x => x.name)].some(n => n.toLowerCase().includes(q))));
      rows.sort((a,b) => (known && st.sort === "need" ? b.needsCount - a.needsCount : st.sort === "ev" ? (b.ev.Radiant ?? -1) - (a.ev.Radiant ?? -1) : 0) || a.name.localeCompare(b.name, "en", { numeric: true }));
      el("[data-count]").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "relic" : "relics"}`;
      el("[data-list]").innerHTML = rows.slice(0, limit).map(r => {
        const matches = byEra.get(r.era) || [];
        const counts = Object.entries(r.counts).filter(([,n])=>n).map(([k,n])=>fmt(n)+" "+k).join(", ");
        const rewardHits = new Set(q ? r.rewards.filter(x => x.name.toLowerCase().includes(q)) : []);
        return `<article class="card relic-entry"><div class="relic-title">${r.image ? art(r.image, "sm") : ""}<div class="grow"><button type="button" class="relic-name" data-relic="${esc(r.name)}">${esc(r.name)}</button>
          ${known ? `<div class="muted">${esc(counts || "None held")}</div>` : ""}</div>${era(r.era)}</div>
          <dl><dt>Farm this relic</dt><dd>${farmLocation(r, data.coverage)}</dd>
          <dt>Open this relic</dt><dd data-opening="${esc(r.era)}">${opening(r.era, matches, rotation?.available)}</dd></dl>
          <div class="relic-meta">${r.vaulted ? '<span class="pill vaulted">Vaulted</span>' : ""}${known && r.needsCount ? `<span class="pill">${fmt(r.needsCount)} needed ${r.needsCount === 1 ? "drop" : "drops"}</span>` : ""}
          ${r.ev.Radiant != null || r.ev.Intact != null ? `<span title="Expected platinum from priced rewards">${plat(r.ev.Radiant)} radiant / ${plat(r.ev.Intact)} intact</span>` : ""}</div>
          <details${rewardHits.size ? " open" : ""}><summary>Rewards (${r.rewards.length})${rewardHits.size ? ` / ${rewardHits.size} matching` : ""}</summary>
          <ul>${r.rewards.map(x=>`<li>${rewardHits.has(x) ? `<mark>${esc(x.name)}</mark>` : esc(x.name)} - ${esc(x.rarity || "Unknown rarity")}${known && x.held != null ? `, ${fmt(x.held)} held` : ""}</li>`).join("")}</ul></details></article>`;
      }).join("") || `<div class="empty">${st.open && !rotation?.available ? "The active fissure filter needs a schedule." : known && owned && !data.relics.length ? "No relics held. Turn off Only mine to browse farming locations." : "No relics match these filters."}</div>`;
      el("[data-more]").hidden = rows.length <= limit;
    };
    draw();
    const reset = () => { limit = 48; draw(); };
    el("[data-search]").oninput = e => { st.q = e.target.value; reset(); };
    el("[data-sort]").onchange = e => { st.sort = e.target.value; reset(); };
    el("[data-era]").onchange = e => {
      st.era = selectedEra = e.target.value;
      if (linkedEra) {
        Object.assign(catalogFilters, { era: selectedEra, owned, q: st.q, open: st.open, sort: st.sort, unvaulted: st.unvaulted });
        location.hash = "#relics";
      } else reset();
    };
    el("[data-open]").onchange = e => { st.open = e.target.checked; reset(); };
    el("[data-unvaulted]").onchange = e => { st.unvaulted = e.target.checked; reset(); };
    el("[data-owned]").onchange = e => {
      st.owned = e.target.checked;
      if (params.has("scope")) { params.set("scope", st.owned ? "owned" : "all"); location.hash = "#relics?" + params; }
      else app.refresh();
    };
    el("[data-more]").onclick = () => { limit += 48; draw(); };
    el("[data-list]").onclick = e => {
      const b = e.target.closest("[data-relic], [data-sources]");
      if (b?.dataset.relic) drawer.openRelic(b.dataset.relic);
      if (b?.dataset.sources) drawer.open(b.dataset.sources, true, { focusTarget: "sources" });
    };
    app.every(() => { if (live() && activeMissions(rotation).map(f => f.id || f.node + f.expiry).join("|") !== missionKey) draw(true); }, 1000);
    app.every(async () => {
      const updated = await api("fissures/rotation").catch(() => ({ ...rotation, error: true }));
      if (live() && JSON.stringify(updated) !== JSON.stringify(rotation)) { rotation = updated; draw(true); }
    }, 60000);
  }
};
