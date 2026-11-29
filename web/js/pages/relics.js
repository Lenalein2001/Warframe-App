import { api, art, era, esc, fmt, plat } from "../lib.js";
import { activeMissions, missionKind, sourceLabel } from "../relic-locations.js";
import * as drawer from "../drawer.js";

const defaults = { owned: true, era: "", q: "", sort: "need", unvaulted: false, open: false };
const catalogFilters = { ...defaults };
let fitFilters;
const eras = ["Lith", "Meso", "Neo", "Axi", "Requiem"];
const option = (value, text, current) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(text)}</option>`;
let version = 0, last, refresh;
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig, s?.ready]);

export default {
  id: "relics", title: "Relics", icon: "relics",
  onState(s) { if (refresh && signature(s) !== last) refresh(); },
  async render(view, params, app) {
    const seq = ++version, route = location.hash, account = app.state?.account?.key ?? null;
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
    let rotation = data.rotation, limit = 48;
    let selectedEra = [...eras, "Omnia"].includes(linkedEra) ? linkedEra : st.era;
    view.innerHTML = `<div class="page"><div class="page-head"><div class="grow"><h1>Relics</h1><p>Find a drop source or a mission to open a relic.</p></div>
      <a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      <div class="toolbar"><input type="search" data-search aria-label="Search relics and rewards" placeholder="Relic or reward" value="${esc(st.q)}">
      <label>Era <select data-era>${[["","All eras"], ...eras.map(e => [e,e]), ["Omnia","Omnia-compatible"]].map(([v,t])=>option(v,t,selectedEra)).join("")}</select></label>
      <label>Sort <select data-sort>${[["need","Needed drops"],["ev","Radiant value"],["name","Name"]].map(([v,t])=>option(v,t,st.sort)).join("")}</select></label></div>
      <div class="toolbar"><label class="check"><input data-owned type="checkbox"${owned ? " checked" : ""}>Only mine</label>
      <label class="check"><input data-open type="checkbox"${st.open ? " checked" : ""}>Can open now</label>
      <label class="check"><input data-unvaulted type="checkbox"${st.unvaulted ? " checked" : ""}>Unvaulted</label><span class="count" data-count role="status"></span></div>
      <p class="muted" data-feed></p><div class="relic-guide" data-list></div><button type="button" class="ghost" data-more>Show more</button></div>`;
    const el = s => view.querySelector(s);
    let missionKey;
    const draw = () => {
      const missions = activeMissions(rotation);
      missionKey = missions.map(f => f.id || f.node + f.expiry).join("|");
      const byEra = new Map(eras.map(e => [e, missions.filter(f => f.eras.includes(e))]));
      const q = st.q.trim().toLowerCase();
      const rows = data.relics.filter(r => (!selectedEra || (selectedEra === "Omnia" ? ["Lith","Meso","Neo","Axi"].includes(r.era) : r.era === selectedEra)) &&
        (!st.unvaulted || !r.vaulted) && (!st.open || byEra.get(r.era)?.length) &&
        (!q || [r.name, ...r.rewards.map(x => x.name)].some(n => n.toLowerCase().includes(q))));
      rows.sort((a,b) => (st.sort === "need" ? b.needsCount - a.needsCount : st.sort === "ev" ? b.ev.Radiant - a.ev.Radiant : 0) || a.name.localeCompare(b.name, "en", { numeric: true }));
      el("[data-count]").textContent = `${fmt(rows.length)} relics`;
      const feed = el("[data-feed]");
      feed.textContent = !rotation?.available ? "Fissure schedule unavailable." : rotation.error ? "Showing the last available fissure schedule." : "";
      feed.hidden = !feed.textContent;
      el("[data-list]").innerHTML = rows.slice(0, limit).map(r => {
        const matches = byEra.get(r.era) || [], f = matches[0];
        const counts = Object.entries(r.counts).filter(([,n])=>n).map(([k,n])=>fmt(n)+" "+k).join(", ");
        return `<article class="card relic-entry"><div class="relic-title">${art(r.image, "sm")}<div class="grow"><button type="button" class="relic-name" data-relic="${esc(r.name)}">${esc(r.name)}</button>
          <div class="muted">${esc(counts || "None tracked")}</div></div>${era(r.era)}</div>
          <dl><dt>Where to get it</dt><dd>${esc(r.source ? sourceLabel(r.source) : r.vaulted ? "Vaulted - check limited sources" : "No source in loaded tables")}</dd>
          <dt>Where to open it</dt><dd>${f ? `${esc(f.node)} - ${esc(f.mission)} (${missionKind(f)})${matches.length > 1 ? ` +${matches.length-1} more` : ""}` : rotation?.available ? "No matching mission" : "Schedule unavailable"}</dd></dl>
          <div class="relic-meta">${r.vaulted ? '<span class="pill vaulted">Vaulted</span>' : ""}${r.needsCount ? `<span class="pill lotus">${fmt(r.needsCount)} needed drops</span>` : ""}
          <span>${plat(r.ev.Radiant)} radiant / ${plat(r.ev.Intact)} intact</span></div>
          <details><summary>Rewards (${r.rewards.length})</summary><ul>${r.rewards.map(x=>`<li>${esc(x.name)} - ${esc(x.rarity || "Unknown rarity")}, ${fmt(x.have)} held</li>`).join("")}</ul></details></article>`;
      }).join("") || '<div class="empty">No relics match. Change the filters or turn off Only mine to browse the catalog.</div>';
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
    el("[data-list]").onclick = e => { const b = e.target.closest("[data-relic]"); if (b) drawer.openRelic(b.dataset.relic); };
    app.every(() => { if (live() && activeMissions(rotation).map(f => f.id || f.node + f.expiry).join("|") !== missionKey) draw(); }, 1000);
    app.every(async () => {
      const updated = await api("fissures/rotation").catch(() => ({ ...rotation, error: true }));
      if (live() && JSON.stringify(updated) !== JSON.stringify(rotation)) { rotation = updated; draw(); }
    }, 60000);
  }
};
