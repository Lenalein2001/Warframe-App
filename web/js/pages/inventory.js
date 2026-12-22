// Inventory: everything the last memory scan (or imported file) holds - resources, mods, arcanes,
// relics, parts, fish, decorations, equipment - searchable, with the game's own icons.

import { $, act, api, artUrl, debounce, esc, fmt, ago } from "../lib.js";
import { changesPanel, defaultChangeFilters, goalLink } from "../inventory-changes.js";
import { catalogOrder, compareNames, stackValue } from "../catalog-order.mjs";
import * as drawer from "../drawer.js";

const defaults = { q: "", kind: "", sort: "name", tradable: false, tracked: false, weapons: false, mastered: false, crafting: "", limit: 240 };
const st = { ...defaults };
// Kinds the details panel knows; the rest have nothing more to show.
const DETAILS = new Set(["Warframes", "Primary", "Secondary", "Melee", "Sentinels", "Archwing", "Arch-Gun", "Arch-Melee",
  "Pets", "Misc", "Prime parts", "Parts", "Relics"]);
// Equipment kinds from the catalog, gathered under one chip.
const EQUIPMENT = new Set(["Warframes", "Primary", "Secondary", "Melee", "Sentinels", "Archwing", "Arch-Gun", "Arch-Melee",
  "Pets", "Misc", "Weapons", "Amps", "Companions"]);
const group = (kind) => (EQUIPMENT.has(kind) ? "Equipment" : kind);

const SORTS = [["name", "Name"], ["count", "Most held"], ["price", "Platinum each"], ["value", "Total platinum"], ["ducats", "Total ducats"]];

const pic = (x) => (x.image
  ? `<img class="inv-pic" loading="lazy" decoding="async" alt="" src="${esc(artUrl(x.image, 52))}" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'inv-pic none'}))">`
  : `<span class="inv-pic none"></span>`);

function tile(x) {
  const open = x.hasDetail ? (x.lookupDetail ? "lookup:" : "") + x.uid : DETAILS.has(x.kind) ? x.uid : null;
  const total = st.sort === "value" || st.sort === "ducats";
  const amount = total ? stackValue(x, st.sort) : null;
  const money = total ? (amount == null ? "" : `<span class="${st.sort === "value" ? "plat" : "duc"}" title="Stack total">${fmt(amount)}</span><span class="muted">total</span>`) : [
    x.price != null ? `<span class="plat" title="Lowest sell order, each">${fmt(x.price)}</span>` : "",
    x.ducats ? `<span class="duc" title="Ducats each">${fmt(x.ducats)}</span>` : "",
  ].join("");
  const usage = x.craftingUses ? `Used in ${fmt(x.craftingUses)} recipe${x.craftingUses === 1 ? "" : "s"}` : x.craftingKnown ? "No known crafting uses" : "Recipe data unavailable";
  return `<${open ? "button type=\"button\"" : "div"} class="inv-tile${open ? " click" : ""}" ${open ? `data-uid="${esc(open)}"` : ""} title="${esc(x.name)}">
    ${pic(x)}<span class="inv-body"><span class="inv-name">${esc(x.name)}</span>
      <span class="inv-meta"><span class="inv-kind">${esc(x.kind)}</span>${x.perSet > 0 ? `<span>${fmt(x.perSet)} per set</span>` : ""}${money}</span>
      ${x.isWeapon || x.craftingUses ? `<span class="inv-meta">${x.mastered === true ? "Mastered - " : ""}${usage}</span>` : ""}</span>
    <span class="inv-count">${x.count > 1 || !EQUIPMENT.has(x.kind) ? fmt(x.count) : ""}</span></${open ? "button" : "div"}>`;
}

const tabs = [["items", "Items"], ["changes", "Changes since last sync"], ["copies", "Copies to keep"]];
function navigation(tab) {
  return `<nav class="toolbar inventory-tabs" aria-label="Inventory views">${tabs.map(([id, name]) =>
    `<a class="btn ghost" href="#inventory?tab=${id}" ${id === tab ? 'aria-current="page"' : ""}>${name}</a>`).join("")}</nav>`;
}

let changeFilters = defaultChangeFilters();
const copyFilters = { query: "", balance: "all", limit: 80 };
// A spare balance is present only after the inventory, recipes and pending records agree.
const craftingShortage = r => r.spare == null || r.required == null || r.owned == null ? null : Math.max(0, r.required - r.owned);
function reserveDrafts(panel) {
  const drafts = new Map();
  for (const editor of panel?.querySelectorAll?.("details[open] form") ?? []) {
    const input = editor.querySelector("input");
    if (!input.disabled) drafts.set(editor.dataset.uid, {
      saved: input.defaultValue, value: input.value,
      focus: editor.contains(document.activeElement) ? document.activeElement.tagName : null
    });
  }
  return drafts;
}
function copiesPanel(view, data, mastered, initialDrafts) {
  const form = view.querySelector("[data-copies]");
  form.innerHTML = `<p class="muted">The minimum is how many to keep after crafting your equipment goals.</p>
    ${!data.hasInventory ? '<p class="muted">Owned and unreserved quantities appear after the first confirmed inventory.</p>' : ""}
    ${data.pending ? '<p class="callout">Recorded picks or builds are awaiting sync. Unreserved quantities will appear after confirmation.</p>' : ""}
    ${!data.complete ? '<p class="callout">Some planned recipes are incomplete. Unreserved quantities are unknown.</p>' : ""}
    <div class="toolbar"><input type="search" aria-label="Find an item" placeholder="Find an item" value="${esc(copyFilters.query)}">
    <label>Show <select data-balance><option value="all">All items</option><option value="shortage">Still needed for crafting</option><option value="crafting">Reserved for crafting goals</option>
      <option value="minimum">Personal minimum set</option><option value="unreserved">Unreserved copies</option><option value="unknown">Unknown balance</option></select></label>
    <label class="check"><input type="checkbox" data-mastered ${mastered ? "checked" : ""}>Mastered weapons only</label></div>
    <div class="inventory-table"><table><thead><tr><th>Item</th><th>Owned</th><th>For crafting</th><th>Keep after crafting</th><th>Unreserved</th></tr></thead>
    <tbody></tbody></table></div><p data-empty hidden>No matching items.</p><button type="button" data-more hidden>Show more</button>`;
  const items = data.copies.sort((a, b) => Number(b.goals.length > 0 || b.minimum > 0) - Number(a.goals.length > 0 || a.minimum > 0) || compareNames(a.name, b.name));
  function draw(drafts = reserveDrafts(form)) {
    const query = copyFilters.query.trim().toLowerCase();
    const rows = items.filter(r => r.name.toLowerCase().includes(query) && (!mastered || r.masteredWeapon)
      && (copyFilters.balance === "all" || (copyFilters.balance === "shortage" && craftingShortage(r) > 0) || (copyFilters.balance === "crafting" && r.goals.length > 0)
        || (copyFilters.balance === "minimum" && r.minimum > 0) || (copyFilters.balance === "unreserved" && r.spare > 0)
        || (copyFilters.balance === "unknown" && r.spare == null)));
    form.querySelector("tbody").innerHTML = rows.slice(0, copyFilters.limit).map(r => `<tr>
      <td>${esc(r.name)}${r.goals.map(g => `<small>${goalLink(g)} &times; ${fmt(g.count)}</small>`).join("")}
      ${craftingShortage(r) > 0 ? `<small class="craft-shortage">Need ${fmt(craftingShortage(r))} more${r.detailKey ? ` / <button type="button" class="route-link" data-copy-source="${esc(r.detailKey)}">Find sources</button>` : ""}</small>` : ""}</td>
      <td>${r.owned == null ? "Unknown" : fmt(r.owned)}</td><td>${r.required == null ? '<span title="Blueprint reusability is unknown">Unknown</span>' : fmt(r.required)}</td><td><details class="reserve-editor">
      <summary aria-label="Edit personal minimum for ${esc(r.name)}, currently ${fmt(r.minimum)}">${fmt(r.minimum)} <span>Edit</span></summary><form data-uid="${esc(r.uid)}">
      <input type="number" required min="0" max="2147483647" step="1" value="${r.minimum}" aria-label="Copies of ${esc(r.name)} to keep">
      <button type="submit" class="ghost" disabled>Save</button></form></details></td><td>${r.spare == null ? "Unknown" : fmt(r.spare)}</td></tr>`).join("");
    if (drafts.size) for (const editor of form.querySelectorAll(".reserve-editor form")) {
      const draft = drafts.get(editor.dataset.uid);
      const input = editor.querySelector("input");
      if (!draft || draft.saved !== input.defaultValue) continue;
      editor.parentElement.open = true;
      input.value = draft.value;
      editor.querySelector("button").disabled = !input.validity.valid || input.value === input.defaultValue;
      if (draft.focus) editor.querySelector(draft.focus === "BUTTON" ? "button" : "input").focus({ preventScroll: true });
    }
    form.querySelector("[data-empty]").hidden = rows.length > 0;
    form.querySelector("[data-more]").hidden = rows.length <= copyFilters.limit;
  }
  form.querySelector("[type=search]").oninput = e => { copyFilters.query = e.target.value; copyFilters.limit = 80; draw(); };
  form.querySelector("[data-mastered]").onchange = e => { location.hash = "inventory?tab=copies" + (e.target.checked ? "&review=mastered" : ""); };
  const balance = form.querySelector("[data-balance]");
  balance.value = copyFilters.balance;
  balance.onchange = () => { copyFilters.balance = balance.value; copyFilters.limit = 80; draw(); };
  form.querySelector("[data-more]").onclick = () => { copyFilters.limit += 80; draw(); };
  form.addEventListener("click", e => {
    const source = e.target.closest("[data-copy-source]");
    if (source) drawer.open(source.dataset.copySource, true, { focusTarget: "sources" });
  });
  form.addEventListener("input", e => {
    if (e.target.type === "number") e.target.form.querySelector("button").disabled = !e.target.validity.valid || e.target.value === e.target.defaultValue;
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const editor = e.target, input = editor.querySelector("input"), button = editor.querySelector("button");
    if (!input.reportValidity()) return;
    const minimum = input.valueAsNumber;
    input.disabled = button.disabled = true;
    const saved = await act("inventory/keep", { accountKey: data.accountKey, uid: editor.dataset.uid, minimum, expected: Number(input.defaultValue) }, "Minimum saved");
    if (!saved) { input.disabled = false; button.disabled = false; }
    if (lastAccount === data.accountKey) window.dispatchEvent(new CustomEvent("wfp:changed"));
  });
  draw(initialDrafts);
}

let renderVersion = 0;
let lastState, lastAccount, refreshInventory;
const signature = state => JSON.stringify([state?.account?.key, state?.sources?.inventory?.baseline, state?.sources?.inventory?.pendingSig, state?.tasks?.sig, state?.ready]);

function pendingRecords(data, open) {
  if (!data.pending) return "";
  const labels = { pick: "Relic pick", claim: "Foundry collection", build: "Recorded build" };
  return `<details class="pending-records"${open ? " open" : ""}><summary>${fmt(data.pending)} ${data.pending === 1 ? "record" : "records"} awaiting inventory sync</summary>
    <ul>${data.pendingGroups.map(g => `<li>${g.onBoard ? goalLink(g) : esc(g.name)} - ${labels[g.kind]}
      ${g.records > 1 ? `(${fmt(g.records)} records)` : ""}</li>`).join("")}</ul></details>`;
}

export default {
  id: "inventory",
  title: "Inventory",
  icon: "inventory",
  onState(state) {
    const next = signature(state);
    if (refreshInventory && next !== lastState) refreshInventory();
  },
  async render(view, params, app) {
    const version = ++renderVersion;
    const route = location.hash;
    const tab = tabs.find(([id]) => id === params.get("tab"))?.[0] || "items";
    const requestedState = signature(app.state);
    let previousDrafts;
    if (tab === "copies" && lastState !== requestedState) {
      if (lastAccount === app.state?.account?.key) previousDrafts = reserveDrafts(view.querySelector?.("[data-copies]"));
      view.innerHTML = '<p role="status">Checking crafting balances...</p>';
    }
    lastState = requestedState;
    if (lastAccount !== app.state?.account?.key) {
      if (lastAccount != null) view.innerHTML = '<p class="muted" role="status">Updating selected account...</p>';
      changeFilters = defaultChangeFilters();
      Object.assign(st, defaults);
      Object.assign(copyFilters, { query: "", balance: "all", limit: 80 });
    }
    lastAccount = app.state?.account?.key;
    refreshInventory = app.refresh;
    const data = await api(tab === "items" ? "inventory" : "inventory/" + tab);
    if (app.active === false || version !== renderVersion || location.hash !== route) return;
    if (data.accountKey !== (app.state?.account?.key ?? null) || requestedState !== signature(app.state)) {
      // Polling retries after the sidebar and the inventory agree on the account.
      lastState = "";
      view.innerHTML = '<p class="muted" role="status">Updating selected account...</p>';
      return;
    }
    if (tab !== "items") {
      const drafts = tab === "copies" ? previousDrafts ?? reserveDrafts(view.querySelector("[data-copies]")) : null;
      view.innerHTML = `<div class="page"><div class="page-head"><h1>Inventory</h1></div>${navigation(tab)}
        ${tab === "changes" ? '<section data-changes></section>' : '<section data-copies></section>'}</div>`;
      if (tab === "changes") changesPanel(view.querySelector("[data-changes]"), data, changeFilters);
      else copiesPanel(view, data, params.get("review") === "mastered", drafts);
      return;
    }
    const items = data.items || [];
    const expanded = view.querySelector(".pending-records")?.open ?? (params.get("pending") === "1");
    const pending = pendingRecords(data, expanded);
    if (!data.source) {
      view.innerHTML = `<div class="page"><div class="page-head"><div><h1>Inventory</h1></div></div>
        ${navigation(tab)}${pending}<div class="empty"><b>No inventory loaded yet</b><a href="#settings?section=accounts">Import an inventory or review sync settings</a></div></div>`;
      return;
    }
    const c = data.currencies || {};
    const cur = (icon, n, label) => (n == null ? "" : `<div class="tile cur"><img src="icons/${icon}.png" alt="" width="26" height="26"><div><b>${fmt(n)}</b><span>${label}</span></div></div>`);
    const kinds = new Map();
    for (const x of items) kinds.set(group(x.kind), (kinds.get(group(x.kind)) || 0) + 1);
    const chips = [...kinds].sort((a, b) => b[1] - a[1] || compareNames(a[0], b[0]));
    const reviewOpen = view.querySelector("#weapon-review")?.open ?? (st.weapons || st.mastered || !!st.crafting);
    view.innerHTML = `<div class="page inventory-page">
      <div class="page-head"><div><h1>Inventory</h1><p>${fmt(items.length)} ${items.length === 1 ? "stack" : "stacks"} - ${esc(data.source)}${data.synced ? " - Synced " + ago(data.synced) : data.imported ? " - Read " + ago(data.imported) : ""}</p></div></div>
      ${navigation(tab)}${pending}<div class="tiles cur-row">${cur("platinum", c.platinum, "Platinum")}${cur("credits", c.credits, "Credits")}${cur("endo", c.endo, "Endo")}${cur("ducats", c.ducats, "Ducats")}</div>
      <div class="catalog-tools inventory-tools">
        <label>Search<input type="search" id="q" placeholder="Item or category" value="${esc(st.q)}" aria-label="Search inventory"></label>
        <label>Sort by<select id="sort">${SORTS.map(([v, l]) => `<option value="${v}"${st.sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <div class="toolbar catalog-scope">
        <label class="check"><input type="checkbox" id="trade" ${st.tradable ? "checked" : ""}>Tradable</label>
        <label class="check"><input type="checkbox" id="tracked" ${st.tracked ? "checked" : ""}>On farming board</label>
        <button id="clear-filters" class="ghost">Clear filters</button>
        <span class="count" id="cnt" role="status"></span>
      </div>
      <details id="weapon-review" class="inventory-review"${reviewOpen ? " open" : ""}><summary>Weapons and crafting <span data-review-count></span></summary>
      <div class="toolbar" aria-label="Inventory use filters">
        <label class="check"><input type="checkbox" id="weapons" ${st.weapons ? "checked" : ""}>Weapons</label>
        <label class="check"><input type="checkbox" id="mastered" ${st.mastered ? "checked" : ""}>Mastered</label>
        <label>Crafting use <select id="crafting">${[["", "Any"], ["used", "Used in a recipe"], ["none", "No known crafting uses"], ["unknown", "Recipe data unavailable"]].map(([v, l]) => `<option value="${v}" ${st.crafting === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <button id="review-weapons" class="ghost" title="Show mastered weapons with no known crafting uses">Review mastered weapons</button>
        <a class="btn ghost" href="#inventory?tab=copies&amp;review=mastered">Copies to keep for mastered weapons</a>
      </div>
      <p class="muted">Mastery applies to the account. Check upgrades and loadouts on each copy before selling.</p></details>
      <div class="kind-chips" id="kinds"><button class="chip ${st.kind ? "" : "on"}" data-kind="">All <span>${fmt(items.length)}</span></button>
        ${chips.map(([k, n]) => `<button class="chip ${st.kind === k ? "on" : ""}" data-kind="${esc(k)}">${esc(k)} <span>${fmt(n)}</span></button>`).join("")}</div>
      <div class="inv-grid" id="grid"></div>
      <div id="more" style="margin-top:12px"></div></div>`;
    // Keep the index local to this inventory response. Changing a filter
    // should not sort thousands of names or recreate unchanged tiles.
    let order, sorted;
    const index = items.map(x => ({ item: x, text: (x.name + "\n" + x.kind).toLowerCase() }));
    let visible = [];
    const draw = () => {
      if (order !== st.sort) {
        order = st.sort;
        const compare = catalogOrder(order);
        visible = []; // Changing value units also changes the tile labels.
        sorted = [...index].sort((a,b) => compare(a.item, b.item));
      }
      const q = st.q.trim().toLowerCase();
      const rows = sorted.filter(({item:x, text}) => (!st.kind || group(x.kind) === st.kind) && (!st.tradable || x.slug) && (!st.tracked || x.onBoard)
        && (!st.weapons || x.isWeapon) && (!st.mastered || x.mastered === true)
        && (!st.crafting || (st.crafting === "used" ? x.craftingUses > 0 : st.crafting === "none" ? x.craftingKnown && !x.craftingUses : !x.craftingKnown && !x.craftingUses))
        && (!q || text.includes(q)));
      const next = rows.slice(0, st.limit);
      $("#cnt").textContent = next.length === rows.length ? `${fmt(rows.length)} shown` : `${fmt(next.length)} of ${fmt(rows.length)} shown`;
      $("#clear-filters").disabled = !(st.sort !== defaults.sort || st.q || st.kind || st.tradable || st.tracked || st.weapons || st.mastered || st.crafting);
      const active = Number(st.weapons) + Number(st.mastered) + Number(!!st.crafting);
      view.querySelector("[data-review-count]").textContent = active ? `(${active} active)` : "";
      const grid = $("#grid");
      if (visible.length && visible.length <= next.length && visible.every((x, i) => x === next[i])) {
        if (next.length > visible.length) grid.insertAdjacentHTML("beforeend", next.slice(visible.length).map(x => tile(x.item)).join(""));
      } else {
        grid.innerHTML = next.map(x => tile(x.item)).join("")
          || `<div class="empty" style="grid-column:1/-1"><b>Nothing matches</b>Change the search or use Clear filters to show all items.</div>`;
      }
      visible = next;
      $("#more").innerHTML = rows.length > st.limit ? `<button id="moreBtn">Show ${fmt(Math.min(240, rows.length - st.limit))} more</button>` : "";
      const mb = $("#moreBtn");
      if (mb) mb.onclick = () => { st.limit += 240; draw(); };
    };
    draw();
    $("#clear-filters").onclick = () => {
      $("#sort").value = st.sort = defaults.sort;
      st.q = st.kind = st.crafting = ""; st.tradable = st.tracked = st.weapons = st.mastered = false; st.limit = 240;
      $("#q").value = $("#crafting").value = "";
      for (const key of ["trade", "tracked", "weapons", "mastered"]) $("#" + key).checked = false;
      for (const chip of view.querySelectorAll("#kinds .chip")) chip.classList.toggle("on", chip.dataset.kind === "");
      draw();
    };
    const queryInput = $("#q");
    queryInput.oninput = debounce(() => {
      if (!queryInput.isConnected || app.active === false) return;
      st.q = queryInput.value; st.limit = 240; draw();
    }, 120);
    $("#trade").onchange = (e) => { st.tradable = e.target.checked; st.limit = defaults.limit; draw(); };
    $("#tracked").onchange = (e) => { st.tracked = e.target.checked; st.limit = 240; draw(); };
    for (const key of ["weapons", "mastered"]) $("#" + key).onchange = (e) => { st[key] = e.target.checked; st.limit = 240; draw(); };
    $("#crafting").onchange = (e) => { st.crafting = e.target.value; st.limit = 240; draw(); };
    $("#review-weapons").onclick = () => {
      st.weapons = st.mastered = true; st.crafting = "none"; st.kind = ""; st.q = ""; st.tracked = st.tradable = false; st.limit = 240;
      $("#tracked").checked = false;
      $("#weapons").checked = $("#mastered").checked = true; $("#crafting").value = "none"; $("#q").value = ""; $("#trade").checked = false;
      for (const x of view.querySelectorAll("#kinds .chip")) x.classList.toggle("on", x.dataset.kind === "");
      draw();
    };
    $("#sort").onchange = e => { st.sort = e.target.value; st.limit = defaults.limit; draw(); };
    $("#kinds").onclick = (e) => {
      const b = e.target.closest("[data-kind]");
      if (!b) return;
      st.kind = b.dataset.kind;
      st.limit = 240;
      for (const x of view.querySelectorAll("#kinds .chip")) x.classList.toggle("on", x === b);
      draw();
    };
    $("#grid").onclick = (e) => { const t = e.target.closest("[data-uid]"); if (t) drawer.open(t.dataset.uid); };
  },
};
