import { api, art, countdown, era, esc, fmt, plat, toast } from "../lib.js";
import { activeMissions, missionKind, sourceLabel } from "../relic-locations.js";
import { filterRelics, heldCopies, refinements, tiers } from "../relic-filters.js";
import { chanceText } from "../relic-odds.js";
import { copyRelicName } from "../clipboard.js";
import * as drawer from "../drawer.js";

const defaults = { owned: true, era: "", q: "", sort: "need", unvaulted: false, open: false, frame: "", part: "", rarity: "", missing: false, refinement: "" };
const catalogFilters = { ...defaults };
let linkedFilters;
const eras = ["Lith", "Meso", "Neo", "Axi", "Requiem"];
const option = (value, text, current) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(text)}</option>`;
let version = 0, last, refresh, filterAccount;
const signature = s => JSON.stringify([s?.account?.key, s?.sources?.inventory?.baseline, s?.sources?.inventory?.pendingSig, s?.sources?.profile?.fetched, s?.ready]);

function ownedChances(odds, chance, stock, refinement) {
  if (!odds?.length) return "";
  const total = stock ? `${esc(chanceText(stock.miss))} across ${fmt(stock.copies)} ${refinement ? esc(refinement) + " " : ""}${stock.copies === 1 ? "copy" : "copies"}` : "Total odds unknown";
  return `<div class="relic-odds">${stock !== undefined ? `<strong class="relic-total">${total}</strong>` : ""}${odds.map(o => {
    const tag = stock === undefined && chance != null && o.chance === chance ? "strong" : "span";
    return `<${tag}>${o.tier} ${o.chance == null ? "odds unknown" : fmt(o.chance) + "%"}</${tag}>`;
  }).join("")}</div>`;
}

function partButtons(frame, selected, needsKnown) {
  if (!frame) return "";
  const labels = new Map([["", "All parts"]]);
  for (const part of frame.parts) {
    const full = part.name || "Unnamed part";
    const name = full.startsWith(frame.name + " ") ? full.slice(frame.name.length + 1) : full;
    const label = name.replace(/ Blueprint$/, "");
    labels.set(part.uid, label + (needsKnown && part.missing > 0 ? " (needed)" : ""));
  }
  if (!labels.has(selected)) labels.set(selected, "Part unavailable");
  return [...labels].map(([uid, label]) => `<button type="button" data-frame-part="${esc(uid)}"
    aria-pressed="${selected === uid}" class="${selected === uid ? "on" : ""}">${esc(label)}</button>`).join("");
}

function refinementComparison(reward) {
  const rates = refinements.map(tier => {
    const chance = reward.chance?.[tier];
    return Number.isFinite(chance) && chance >= 0 && chance <= 100 ? chance : null;
  });
  if (rates.every(rate => rate === null)) return '<div class="muted">Drop chances unavailable</div>';
  if (rates.every(rate => rate === rates[0])) return `<div class="muted">${fmt(rates[0])}% at every refinement</div>`;
  const best = rates.every(rate => rate !== null) ? Math.max(...rates) : null;
  return `<section class="relic-refinements" aria-label="Drop chance at each refinement"><small>Drop chance per opening</small>
    <div class="relic-refinement-grid">${refinements.map((tier, i) => {
      const highest = best !== null && rates[i] === best;
      return `<div class="relic-refinement${highest ? " best" : ""}"><span>${tier}</span><strong>${rates[i] === null ? "Unknown" : fmt(rates[i]) + "%"}</strong>${highest ? "<small>Best</small>" : ""}</div>`;
    }).join("")}</div></section>`;
}

function targetDrops(hits, needsKnown, owned, refinement) {
  if (!hits.length) return "";
  const compareRefinements = hits.length === 1 && !refinement;
  const displayedTiers = refinement ? [refinement] : compareRefinements ? [] : owned?.length ? owned.map(o => o.tier) : ["Intact", "Radiant"];
  return `<ul class="relic-targets">${hits.map(({ reward, missing }) => {
    const odds = displayedTiers.flatMap(k => {
      const rate = reward.chance?.[k];
      if (Number.isFinite(rate) && rate >= 0 && rate <= 100) return [k + " " + fmt(rate) + "%"];
      return refinement ? [k + " odds unknown"] : [];
    });
    return `<li><strong>${esc(reward.name)}</strong>
      <div><span class="relic-tier" data-tier="${esc(reward.rarity)}">${esc(reward.rarity || "Unknown rarity")}</span>
      ${needsKnown && missing > 0 ? '<span class="pill">Needed</span>' : ""}
      ${odds.length ? `<span>${odds.join(" / ")}</span>` : ""}</div>
      ${compareRefinements ? refinementComparison(reward) : ""}</li>`;
  }).join("")}</ul>`;
}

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
    const seq = ++version, account = app.state?.account?.key ?? null;
    let route = location.hash;
    if (filterAccount !== account) {
      Object.assign(catalogFilters, defaults); linkedFilters = null; filterAccount = account;
    }
    const linkedEra = params.get("fit"), linkedFrame = params.get("frame");
    const linkedPart = linkedFrame && linkedFrame !== "*" ? params.get("part") : null;
    const link = linkedEra || linkedFrame || params.has("scope") ? JSON.stringify([linkedEra, linkedFrame, linkedPart]) : null;
    if (!link) linkedFilters = null;
    else if (linkedFilters?.link !== link) linkedFilters = { ...defaults, link, frame: linkedFrame || "",
      part: linkedPart || "", sort: linkedPart ? "chance" : defaults.sort,
      era: [...eras, "Omnia"].includes(linkedEra) ? linkedEra : "" };
    const st = linkedFilters || catalogFilters;
    const live = () => app.active !== false && seq === version && route === location.hash && account === (app.state?.account?.key ?? null);
    const next = signature(app.state);
    if (last !== next) view.innerHTML = '<p class="muted" role="status">Loading selected inventory...</p>';
    last = next; refresh = app.refresh;
    const owned = params.has("scope") ? params.get("scope") === "owned" : st.owned;
    const data = await api("relics/guide" + (owned ? "?owned=1" : ""));
    if (!live()) return;
    if (data.accountKey !== account || signature(app.state) !== next) { last = ""; view.innerHTML = '<p role="status">Updating selected account...</p>'; return; }
    const known = data.inventoryKnown === true;
    const frames = data.frames ?? [];
    const needsKnown = known && !data.pending && frames.some(frame => frame.parts.some(part => part.missing != null));
    if (!needsKnown) st.missing = false;
    if (!known) st.refinement = "";
    const frameOptions = [["", "All rewards"], ["*", "Any Prime frame"], ...frames.map(frame => [frame.name, frame.name])];
    if (!frameOptions.some(([key]) => key === st.frame)) frameOptions.push([st.frame, st.frame + " (unavailable)"]);
    const canRankOdds = known && !data.pending;
    const canRankNeeds = canRankOdds && data.relics.some(r => r.needsCount != null);
    const sorts = [...(canRankNeeds ? [["need","Needed drops"]] : []),
      ...(canRankOdds ? [["chance","Best owned odds"], ["stock","Odds across copies"]] : []),
      ...(known ? [["copies","Most copies"]] : []), ["frame","Frame A-Z"], ["rare","Rare frame parts first"],
      ["common","Common frame parts first"], ["ev","Radiant value"], ["name","Relic name"]];
    const selectedSort = () => sorts.some(([value]) => value === st.sort) ? st.sort : "name";
    let rotation = data.rotation, limit = 48;
    view.innerHTML = `<div class="page relic-page"><div class="page-head"><div class="grow"><h1>Relics</h1></div>
      <a class="btn ghost" href="#farming?plan=relics">Plan relic runs</a></div>
      <div class="relic-filters">
      <label>Search <input type="search" data-search aria-label="Search relics and rewards" placeholder="Relic or reward" value="${esc(st.q)}"></label>
      <label>Prime frame <select data-frame>${frameOptions.map(([v,t])=>option(v,t,st.frame)).join("")}</select></label>
      <label>Drop rarity <select data-rarity>${["", ...tiers].map(v=>option(v,v || "All rarities",st.rarity)).join("")}</select></label>
      <label>Era <select data-era>${[["","All eras"], ...eras.map(e => [e,e]), ["Omnia","Omnia-compatible"]].map(([v,t])=>option(v,t,st.era)).join("")}</select></label>
      <label>Sort by <select data-sort>${sorts.map(([v,t])=>option(v,t,selectedSort())).join("")}</select></label></div>
      <div class="seg relic-parts" role="group" aria-label="Frame part" data-parts hidden></div>
      <div class="toolbar"><label class="check"><input data-owned type="checkbox"${owned && known ? " checked" : ""}${known ? "" : " disabled"}>Only mine</label>
      <label class="check relic-refinement-filter">Owned refinement <select data-refinement${known ? "" : " disabled"}>${["", ...refinements].map(v=>option(v,v || "Any refinement",st.refinement)).join("")}</select></label>
      <label class="check"><input data-missing type="checkbox"${st.missing ? " checked" : ""}${needsKnown ? "" : " disabled"}>Missing frame parts</label>
      <label class="check"><input data-open type="checkbox"${st.open ? " checked" : ""}>Active fissure</label>
      <label class="check"><input data-unvaulted type="checkbox"${st.unvaulted ? " checked" : ""}>Unvaulted</label>
      <button type="button" class="ghost" data-reset>Clear filters</button><span class="count" data-count role="status"></span></div>
      ${known ? "" : '<p class="muted" role="status">Browsing the catalog. Owned relics and needed rewards appear after an inventory sync.</p>'}
      ${known && data.pending ? '<p class="muted" role="status">Relic counts are from your last inventory sync.</p>' : ""}
      ${known && !needsKnown && frames.length ? '<p class="muted" role="status">Missing frame parts will update after inventory and Foundry sync.</p>' : ""}
      <p class="muted" data-odds-hint hidden></p>
      <p class="muted" data-feed></p><div class="relic-guide" data-list></div><button type="button" class="ghost" data-more>Show more</button></div>`;
    const el = s => view.querySelector(s);
    const parts = el("[data-parts]");
    const drawParts = () => {
      parts.innerHTML = partButtons(frames.find(frame => frame.name === st.frame), st.part, needsKnown);
      parts.hidden = !parts.innerHTML;
    };
    drawParts();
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
      const sort = selectedSort();
      const hint = el("[data-odds-hint]");
      hint.hidden = sort !== "chance" && sort !== "stock";
      if (!hint.hidden) {
        const target = st.frame || st.rarity || st.missing || q ? "a highlighted reward" : "a Prime frame part";
        hint.textContent = sort === "stock"
          ? `Chance of getting ${target} at least once from all your ${st.refinement ? st.refinement + " " : ""}copies of that relic${st.refinement ? "" : " at their current refinements"}.`
          : `Chance of getting ${target} using ${st.refinement ? "one " + st.refinement + " copy" : "one of your relics at its current refinement"}.`;
      }
      const rows = filterRelics(data.relics, frames, { ...st, sort }, byEra);
      const counts = known ? rows.map(row => heldCopies(row.relic, st.refinement)) : [];
      const total = known && counts.every(n => n !== null) ? counts.reduce((sum, n) => sum + n, 0) : null;
      const copies = total === null ? "" : ` / ${fmt(total)} ${st.refinement ? st.refinement + " " : ""}${total === 1 ? "copy" : "copies"} held`;
      el("[data-count]").textContent = `${fmt(rows.length)} ${rows.length === 1 ? "relic" : "relics"}${copies}`;
      el("[data-reset]").disabled = !owned && Object.keys(defaults).every(k => k === "owned" || st[k] === defaults[k]);
      el("[data-list]").innerHTML = rows.slice(0, limit).map(({ relic: r, hits, spotlight, odds, chance, stock }) => {
        const matches = byEra.get(r.era) || [];
        const counts = Object.entries(r.counts).filter(([k,n])=>n && (!st.refinement || k === st.refinement)).map(([k,n])=>fmt(n)+" "+k).join(", ");
        const rewardHits = new Set((spotlight.length ? spotlight : hits).map(hit => hit.reward)
          .filter(x => spotlight.length || q && x.name.toLowerCase().includes(q)));
        const targets = !spotlight.length && rewardHits.size === 1 ? hits.filter(hit => rewardHits.has(hit.reward)) : spotlight;
        return `<article class="card relic-entry"><div class="relic-title">${r.image ? art(r.image, "sm") : ""}<div class="grow"><button type="button" class="relic-name" data-relic="${esc(r.name)}">${esc(r.name)}</button>
          ${known ? `<div class="muted">${esc(counts || "None held")}</div>` : ""}</div>${era(r.era)}</div>
          ${ownedChances(odds, chance, stock, st.refinement)}
          ${targetDrops(targets, needsKnown, odds, st.refinement)}
          <dl><dt>Farm this relic</dt><dd>${farmLocation(r, data.coverage)}</dd>
          <dt>Open this relic</dt><dd data-opening="${esc(r.era)}">${opening(r.era, matches, rotation?.available)}</dd></dl>
          <div class="relic-meta">${r.vaulted ? '<span class="pill vaulted">Vaulted</span>' : ""}${known && !data.pending && !spotlight.length && r.needsCount ? `<span class="pill">${fmt(r.needsCount)} needed ${r.needsCount === 1 ? "drop" : "drops"}</span>` : ""}
          ${r.ev.Radiant != null || r.ev.Intact != null ? `<span title="Expected platinum from priced rewards">${plat(r.ev.Radiant)} radiant / ${plat(r.ev.Intact)} intact</span>` : ""}
          <button type="button" class="ghost relic-copy" data-copy-name="${esc(r.name)}" aria-label="Copy name of ${esc(r.name)}">Copy name</button></div>
          <details${rewardHits.size && !spotlight.length ? " open" : ""}><summary>Rewards (${r.rewards.length})${rewardHits.size ? ` / ${rewardHits.size} matching` : ""}</summary>
          <ul>${r.rewards.map(x=>`<li>${rewardHits.has(x) ? `<mark>${esc(x.name)}</mark>` : esc(x.name)} - ${esc(x.rarity || "Unknown rarity")}${known && x.held != null ? `, ${fmt(x.held)} held` : ""}</li>`).join("")}</ul></details></article>`;
      }).join("") || `<div class="empty">${st.open && !rotation?.available ? "The active fissure filter needs a schedule." : st.refinement ? `No ${esc(st.refinement)} relics match these filters. <button type="button" class="ghost" data-any-refinement>Any refinement</button>` : known && owned ? 'No matching relics held. <button type="button" class="ghost" data-browse-all>Search all relics</button>' : "No relics match these filters."}</div>`;
      el("[data-more]").hidden = rows.length <= limit;
    };
    draw();
    const reset = () => { limit = 48; draw(); };
    const updateLink = () => {
      if (!link) return;
      for (const [param, value] of [["frame", st.frame], ["part", st.part], ["fit", st.era]]) {
        if (value) params.set(param, value); else params.delete(param);
      }
      st.link = JSON.stringify([params.get("fit"), params.get("frame"), params.get("part")]);
      if (!params.has("scope")) params.set("scope", owned ? "owned" : "all");
      history.replaceState(null, "", "#relics?" + params);
      route = location.hash;
    };
    parts.onclick = e => {
      const selected = e.target.closest("[data-frame-part]");
      if (!selected) return;
      st.part = selected.dataset.framePart;
      for (const button of parts.querySelectorAll("button")) {
        button.classList.toggle("on", button === selected);
        button.setAttribute("aria-pressed", String(button === selected));
      }
      updateLink();
      reset();
    };
    el("[data-search]").oninput = e => { st.q = e.target.value; reset(); };
    for (const key of ["sort", "era", "frame", "rarity", "refinement"])
      el(`[data-${key}]`).onchange = e => {
        st[key] = e.target.value;
        if (key === "frame") { st.part = ""; drawParts(); }
        if (key === "frame" || key === "era") updateLink();
        reset();
      };
    for (const key of ["open", "unvaulted", "missing"])
      el(`[data-${key}]`).onchange = e => { st[key] = e.target.checked; reset(); };
    el("[data-reset]").onclick = () => {
      Object.assign(catalogFilters, defaults, { owned: false });
      if (params.toString()) location.hash = "#relics";
      else app.refresh();
    };
    el("[data-owned]").onchange = e => {
      st.owned = e.target.checked;
      if (params.has("scope")) { params.set("scope", st.owned ? "owned" : "all"); location.hash = "#relics?" + params; }
      else app.refresh();
    };
    el("[data-more]").onclick = () => { limit += 48; draw(); };
    el("[data-list]").onclick = e => {
      if (e.target.closest("[data-any-refinement]")) {
        st.refinement = "";
        el("[data-refinement]").value = "";
        reset();
        el("[data-refinement]").focus();
        return;
      }
      if (e.target.closest("[data-browse-all]")) { el("[data-owned]").click(); return; }
      const copy = e.target.closest("[data-copy-name]");
      if (copy) {
        const name = copy.dataset.copyName;
        return copyRelicName(name).then(ok => { if (live()) toast(ok ? `Copied ${name}` : "Couldn't copy the relic name. Try again.", !ok); });
      }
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
