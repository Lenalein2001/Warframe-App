import { $, api, art, esc, fmt, plat } from "../lib.js";
import { sectionNav } from "../account-report.js";

const UNITS = { "Range": "m", "Punch Through": "m", "Combo Duration": "s", "Initial Combo": "" };
const gradeClass = (g) => (g?.[0] === "A" ? "a" : g?.[0] === "B" ? "b" : "c");

/** The last riven the hotkey read: the same grades and prices as the panel over the game. */
function rivenCard(r) {
  if (!r || (!r.weapon && !r.error)) {
    return `<div class="empty"><b>No riven read yet</b>Scan a visible card with your <a href="#settings?section=overlays">configured riven hotkey</a>. Weapon ranges are available without a scan.</div>`;
  }
  if (r.error) return `<div class="callout">${esc(r.error)}</div>`;
  const m = r.market;
  const med = (k) => r.traded?.[k]?.median;
  return `<div class="riv-head">${art(r.image, "lg")}<div class="grow"><div class="riv-weapon">${esc(r.weapon)}</div>
      <div class="muted">${r.positives} positives${r.negatives ? " + 1 negative" : ""}${r.unread ? ` - ${r.unread} not readable` : ""} - ${esc(new Date(r.t * 1000).toLocaleString())}</div></div>
      ${r.overall ? `<span class="riv-overall ${gradeClass(r.overall)}" title="Average deviation of the readable stats">${esc(r.overall)}</span>` : ""}</div>
    <div class="riv-stats">${r.stats.map((g) => `<div class="riv-stat"><span class="riv-grade ${gradeClass(g.grade)}">${g.outOfRange || g.signConflict ? "Check" : esc(g.grade)}</span>
      <span class="grow">${g.value < 0 ? "-" : "+"}<b>${Math.abs(g.value)}${esc(g.unit ?? UNITS[g.stat] ?? "%")}</b> ${esc(g.stat)}</span><span class="muted num">${g.deviation > 0 ? "+" : ""}${g.deviation.toFixed(1)}%</span>
      <div class="riv-roll ${gradeClass(g.grade)}"><i style="width:${Math.max(0, Math.min(100, (g.deviation + 10) * 5))}%"></i></div></div>`).join("")}</div>
    <div class="tiles" style="margin-top:12px">
      <div class="tile"><b>${m?.count ? plat(m.lowest) : "Unknown"}</b><span>${m ? `lowest of ${fmt(m.count)} listed with these positives` : esc(r.marketError || "No listing data")}</span></div>
      <div class="tile"><b>${m?.median != null ? plat(m.median) : "Unknown"}</b><span>median listing</span></div>
      <div class="tile"><b>${med("rerolled") != null ? plat(Math.round(med("rerolled"))) : "Unknown"}</b><span>weapon trade median, rerolled</span></div>
      <div class="tile"><b>${med("unrolled") != null ? plat(Math.round(med("unrolled"))) : "Unknown"}</b><span>weapon trade median, unrolled</span></div></div>
    ${m?.url ? `<p style="margin:10px 0 0"><a href="${esc(m.url)}" target="_blank" rel="noopener">See these listings on warframe.market</a></p>` : ""}`;
}


const tabs = [["ranges", "Weapon ranges"], ["scan", "Last scan"]];
let version = 0, refresh, lastOwner, catalogReady, selected = "", positive = 3, negative = 1;
export default {
  id: "rivens", title: "Rivens", icon: "rivens",
  onState(state) {
    if (refresh && (lastOwner !== (state.account?.key ?? null) || (catalogReady != null && catalogReady !== Boolean(state.ready)))) refresh();
  },
  async render(view, params, app) {
    const run = ++version, hash = location.hash, owner = app.state.account?.key ?? null;
    lastOwner = owner; refresh = app.refresh;
    const current = () => app.active !== false && run === version && hash === location.hash && owner === (app.state?.account?.key ?? null);
    const tab = params.get("view") === "scan" ? "scan" : "ranges";
    catalogReady = tab === "ranges" ? Boolean(app.state.ready) : null;
    view.innerHTML = `<div class="page report-page"><div class="page-head"><h1>Rivens</h1></div>${sectionNav("rivens", "view", tabs, tab, "Riven views")}
      <section class="card" data-riven>Loading...</section></div>`;
    const panel = view.querySelector("[data-riven]");
    if (tab === "scan") {
      let previous, sequence = 0;
      const read = async () => {
        const token = ++sequence;
        let r;
        try { r = await api("riven/result"); }
        catch (error) {
          if (current() && token === sequence) { panel.textContent = error.message; previous = undefined; }
          return;
        }
        if (!current() || token !== sequence) return;
        if (r.accountKey !== owner) { panel.textContent = "Waiting for the selected account."; previous = undefined; return; }
        const text = JSON.stringify(r);
        if (previous !== text) {
          panel.innerHTML = rivenCard(r) + (r.weapon ? `<a class="btn" href="#rivens?weapon=${encodeURIComponent(r.weapon)}">View weapon ranges</a>` : "");
          previous = text;
        }
      };
      await read(); if (current()) app.every(read, 5000); return;
    }
    const catalog = await api("rivens");
    if (!current()) return;
    const weapons = catalog.rows.map(r => r.name).sort((a,b) => a.localeCompare(b));
    if (!weapons.length) {
      if (catalogReady) panel.innerHTML = '<p role="status">Weapon dispositions are missing. <a href="#settings?section=advanced">Open Settings</a> and choose Re-download game data.</p>';
      else panel.textContent = app.state.dataError || "Waiting for the weapon catalog.";
      return;
    }
    const wanted = params.get("weapon") || selected;
    selected = weapons.includes(wanted) ? wanted : weapons[0];
    const unavailable = params.has("weapon") && !weapons.includes(wanted);
    panel.innerHTML = `<h2>Roll ranges</h2>${unavailable ? `<p class="muted">${esc(wanted)} has no catalog entry. Choose a weapon to see its ranges.</p>` : ""}
      <div class="toolbar"><label>Weapon <select data-weapon>${unavailable ? '<option value="" selected>Choose a weapon</option>' : ""}${weapons.map(w =>
      `<option ${!unavailable && w === selected ? "selected" : ""}>${esc(w)}</option>`).join("")}</select></label>
      <label>Roll configuration <select data-roll>${[[2,0],[2,1],[3,0],[3,1]].map(([p,n]) =>
        `<option value="${p},${n}" ${p === positive && n === negative ? "selected" : ""}>${p} buffs, ${n} curse${n === 1 ? "" : "s"}</option>`).join("")}</select></label></div>
      <div data-ranges aria-live="polite"></div>`;
    const weapon = panel.querySelector("[data-weapon]"), roll = panel.querySelector("[data-roll]"), box = panel.querySelector("[data-ranges]");
    let sequence = 0;
    const show = async () => {
      const token = ++sequence;
      selected = weapon.value; [positive, negative] = roll.value.split(",").map(Number);
      if (!selected) { box.textContent = ""; return; }
      box.textContent = "Loading ranges...";
      try {
        const r = await api("riven?" + new URLSearchParams({weapon: selected, pos: positive, neg: negative}));
        if (!current() || token !== sequence) return;
        const range = (low, high, unit) => `${fmt(low)} to ${fmt(high)}${esc(unit)}`;
        box.innerHTML = `<p><b>${esc(r.weapon)}</b> - disposition ${fmt(r.disposition)}</p>
          <div class="table-wrap"><table class="table"><thead><tr><th>Stat</th><th>Buff magnitude</th>${negative ? "<th>Curse magnitude</th>" : ""}</tr></thead>
          <tbody>${r.stats.map(s => `<tr><td>${esc(s.stat)}</td><td>${s.buffAvailable === false ? "Not listed" : range(s.min, s.max, s.unit)}</td>
          ${negative ? `<td>${s.negMin == null ? "Not listed" : range(s.negMin, s.negMax, s.unit)}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
      } catch(e) { if (current() && token === sequence) box.textContent = e.message; }
    };
    weapon.onchange = roll.onchange = show;
    await show();
  }
};
