import { esc, fmt } from "./lib.js";
import { open, openRelic } from "./drawer.js";
import { chanceText, logMiss } from "./relic-odds.js";
import { compareNames } from "./catalog-order.mjs";

export function relicPlan(view, data, sources, target, squad) {
  const matching = [2, 3, 4].includes(Number(squad)) ? Number(squad) : 1;
  const catalogRoute = part => {
    const params = new URLSearchParams({ scope: "all" });
    if (part) params.set("reward", part);
    if (matching > 1) params.set("squad", matching);
    if (sources) params.set("show", "sources");
    return "#relics?" + params;
  };
  const header = `<div class="page-head"><div><a href="#farming">Farming board</a><h1>Relic run planner</h1></div>
    <a class="btn ghost" href="${esc(catalogRoute(target))}">Browse relic catalog</a></div>`;
  const empty = {
    goals: 'Add equipment to your <a href="#farming">farming board</a> to plan a run.',
    inventory: "A confirmed inventory sync is needed to match your relics to your goals.",
    catalog: "Relic reward data is unavailable.",
    pending: 'Waiting for inventory confirmation. <a href="#inventory?pending=1">Review pending records</a>.'
  };
  const coverage = data.skipped?.length ? `<p class="callout">Ownership unknown for ${data.skipped.map(esc).join(", ")}. These goals are excluded.</p>` : "";
  if (data.status !== "ready" || !data.parts.length) {
    view.innerHTML = `<div class="page">${header}${coverage}<p role="status">${empty[data.status] || "No known relic drops are missing for the equipment goals covered by this inventory."}</p></div>`;
    return;
  }
  const unavailableTarget = target && !data.parts.some(p => p.uid === target);
  if (unavailableTarget) target = "";
  const runs = (target ? data.runs.flatMap(r => {
    const drop = r.parts.find(p => p.uid === target);
    return drop ? [{ ...r, chance: drop.chance, parts: [drop] }] : [];
  }) : [...data.runs]).sort((a, b) =>
    (b.chance ?? -1) - (a.chance ?? -1) || compareNames(a.name, b.name));
  const held = runs.filter(r => r.owned > 0);
  const others = runs.filter(r => r.owned === 0);
  const rows = sources ? others : held;
  const route = (other, part, size = matching) => "#farming?plan=relics" + (other ? "&show=sources" : "") +
    (part ? "&part=" + encodeURIComponent(part) : "") + (size > 1 ? "&squad=" + size : "");
  const tab = (other, label) => `<a class="btn ghost" href="${esc(route(other, target))}"${sources === other ? ' aria-current="page"' : ""}>${label}</a>`;
  view.innerHTML = `<div class="page">${header}
    ${coverage}${data.foundryKnown ? "" : '<p class="callout">Foundry coverage is unknown. Listed parts may already be building.</p>'}
    ${unavailableTarget ? '<p class="callout">This reward is not among your listed missing parts. Showing all missing parts.</p>' : ""}
    <details class="finished-goals"><summary>Missing parts (${fmt(data.parts.length)})</summary>
      <ul>${data.parts.map(p => `<li><a href="${esc(catalogRoute(p.uid))}">${esc(p.name)}</a> - need ${fmt(p.need)} for ${p.goals.map(esc).join(", ")}</li>`).join("")}</ul></details>
    <div class="toolbar"><label>Target <select data-part><option value="">Any missing part</option>${data.parts.map(p =>
      `<option value="${esc(p.uid)}"${target === p.uid ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    <label>Matching relics <select data-squad>${[1,2,3,4].map(n =>
      `<option value="${n}"${matching === n ? " selected" : ""}>${n === 1 ? "1 (your relic)" : n + " in squad"}</option>`).join("")}</select></label>
    <nav class="inventory-tabs" aria-label="Relic sources">${tab(false, `In inventory (${fmt(held.length)})`)} ${tab(true, `Other sources (${fmt(others.length)})`)}</nav></div>
    <h2>${sources ? "Other relic sources" : "Relics in inventory"}</h2>
    ${rows.length ? `<p class="muted">${matching === 1 ? "Chance your relic offers a target part in one run." :
      `Chance at least one target part is offered when ${matching} players each open the same relic at the listed refinement.`}</p>
      <ul class="relic-runs" aria-label="Ranked relic runs"></ul><button type="button" class="ghost" data-more>Show more</button>`
      : `<p role="status">${sources ? "No other relic sources are listed for these parts." : "No matching relics in your inventory."}</p>`}</div>`;
  view.querySelector("[data-part]").onchange = e => { location.hash = route(sources, e.target.value); };
  view.querySelector("[data-squad]").onchange = e => { location.hash = route(sources, target, Number(e.target.value)); };
  if (!rows.length) return;
  const body = view.querySelector(".relic-runs");
  const more = view.querySelector("[data-more]");
  let shown = 0;
  function next() {
    const batch = rows.slice(shown, shown + 40);
    body.insertAdjacentHTML("beforeend", batch.map(r => {
      const tier = r.name.split(" ")[0];
      const fissures = ["Lith", "Meso", "Neo", "Axi", "Requiem"].includes(tier)
        ? `<a href="#fissures?era=${tier}" aria-label="View fissures for ${esc(r.name)}">View fissures</a>` : "";
      const part = r.parts.length === 1 ? r.parts[0] : null;
      const compare = part ? `<a href="${esc(catalogRoute(part.uid))}" aria-label="Compare relics for ${esc(part.name)}">Compare relics</a>` : "";
      return `<li><div><button type="button" class="relic-name" data-relic="${esc(r.name)}">${esc(r.name)}</button>
        <small>${esc(r.refinement)} / ${sources ? (r.vaulted ? "Vaulted" : "Unvaulted") : fmt(r.owned) + " owned"}</small></div>
        <div class="run-targets">${r.parts.map(p => esc(p.name)).join(", ")}<div class="row wrap">
          <button class="route-link" type="button" data-acquire="${esc(r.name)}">Farm relic</button>${fissures}${compare}</div></div>
        <div class="run-chance"><b>${esc(chanceText(logMiss(r.chance, matching)))}</b><small>per run</small></div></li>`;
    }).join(""));
    shown += batch.length;
    more.hidden = shown === rows.length;
  }
  next();
  more.onclick = next;
  body.onclick = e => {
    const acquire = e.target.closest("[data-acquire]");
    if (acquire) { open(acquire.dataset.acquire, true, { focusTarget: "sources" }); return; }
    const button = e.target.closest("[data-relic]");
    if (button) openRelic(button.dataset.relic);
  };
}
