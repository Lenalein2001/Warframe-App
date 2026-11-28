import { esc, fmt } from "./lib.js";
import { openRelic } from "./drawer.js";

export function relicPlan(view, data, sources, target) {
  const header = '<div class="page-head"><div><a href="#farming">Farming board</a><h1>Relic run planner</h1></div></div>';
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
  if (!data.parts.some(p => p.uid === target)) target = "";
  const runs = target ? data.runs.flatMap(r => {
    const drop = r.parts.find(p => p.uid === target);
    return drop ? [{ ...r, chance: drop.chance, parts: [drop] }] : [];
  }).sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1) || a.name.localeCompare(b.name)) : data.runs;
  const held = runs.filter(r => r.owned > 0);
  const others = runs.filter(r => r.owned === 0);
  const rows = sources ? others : held;
  const route = (other, part) => "#farming?plan=relics" + (other ? "&show=sources" : "") + (part ? "&part=" + encodeURIComponent(part) : "");
  const tab = (other, label) => `<a class="btn ghost" href="${esc(route(other, target))}"${sources === other ? ' aria-current="page"' : ""}>${label}</a>`;
  view.innerHTML = `<div class="page">${header}
    <p>Ranked by the chance that your own relic drops a target part in one opening. Quantities use your last confirmed inventory.</p>
    ${coverage}${data.foundryKnown ? "" : '<p class="callout">Foundry coverage is unknown. Listed parts may already be building.</p>'}
    <details class="finished-goals"><summary>Missing parts (${fmt(data.parts.length)})</summary>
      <ul>${data.parts.map(p => `<li>${esc(p.name)} - need ${fmt(p.need)} for ${p.goals.map(esc).join(", ")}</li>`).join("")}</ul></details>
    <div class="toolbar"><label>Target <select data-part><option value="">Any missing part</option>${data.parts.map(p =>
      `<option value="${esc(p.uid)}"${target === p.uid ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    <nav class="inventory-tabs" aria-label="Relic sources">${tab(false, `In inventory (${fmt(held.length)})`)} ${tab(true, `Other sources (${fmt(others.length)})`)}</nav></div>
    <h2>${sources ? "Other relic sources" : "Relics in inventory"}</h2>
    ${rows.length ? `<div class="inventory-table"><table><thead><tr><th>Relic</th><th>Refinement</th><th>${sources ? "Source" : "Owned"}</th><th>Chance per opening</th><th>Useful drops</th></tr></thead>
      <tbody></tbody></table></div><button type="button" class="ghost" data-more>Show more</button>`
      : `<p role="status">${sources ? "No other relic sources are listed for these parts." : "No matching relics in your inventory."}</p>`}</div>`;
  view.querySelector("[data-part]").onchange = e => { location.hash = route(sources, e.target.value); };
  if (!rows.length) return;
  const body = view.querySelector("tbody");
  const more = view.querySelector("[data-more]");
  let shown = 0;
  function next() {
    const batch = rows.slice(shown, shown + 40);
    body.insertAdjacentHTML("beforeend", batch.map(r => `<tr><td><button type="button" class="ghost" data-relic="${esc(r.name)}">${esc(r.name)}</button></td>
      <td>${esc(r.refinement)}</td><td>${sources ? (r.vaulted ? "Vaulted" : "Unvaulted") : fmt(r.owned)}</td>
      <td>${r.chance == null ? "Unknown" : Number(r.chance.toFixed(2)) + "%"}</td><td>${r.parts.map(p => esc(p.name)).join(", ")}</td></tr>`).join(""));
    shown += batch.length;
    more.hidden = shown === rows.length;
  }
  next();
  more.onclick = next;
  body.onclick = e => {
    const button = e.target.closest("[data-relic]");
    if (button) openRelic(button.dataset.relic);
  };
}
