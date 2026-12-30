// The detail drawer: one item, part or relic, from anywhere in the app.

import { $, artUrl, act, api, art, duc, era, esc, fmt, hydrateIcons, icon, plat, statusPill, TASK_STATE, toast } from "./lib.js";
import { ICON, gimg } from "./game.js";
import { copyRelicName } from "./clipboard.js";
import { activeMissions, openingLocations } from "./relic-locations.js";

let stack = [];
let opener;
let requestVersion = 0;
let missionTimer;
let account = null;
export function setAccount(key) { account = key; }
function canDisplay(result, version) {
  if (version !== requestVersion) return false;
  if (result.accountKey === account) return true;
  close();
  return false;
}

export const isOpen = () => !$("#drawer").hidden;

function copyRelic(name) {
  void copyRelicName(name).then(ok => toast(ok ? `Copied ${name}` : "Couldn't copy the relic name. Try Copy name in its details.", !ok));
}

export function openRelic(name) {
  copyRelic(name);
  return open(name);
}

/** Something was changed from the drawer: pages listening re-render. */
const changed = () => window.dispatchEvent(new CustomEvent("wfp:changed"));

export function close({ preserveItem = false, focus = true } = {}) {
  clearInterval(missionTimer);
  requestVersion++;
  $("#drawer").hidden = true;
  $("#scrim").hidden = true;
  stack = [];
  // Back to the page, so its keyboard shortcuts work again.
  if (focus) (opener?.isConnected && !opener.closest("[hidden]") ? opener : $("#view")).focus();
  opener = null;
  if (preserveItem) return;
  const [route, query] = location.hash.split("?");
  const params = new URLSearchParams(query);
  if (params.has("item")) {
    params.delete("item");
    history.replaceState(null, "", route + (params.size ? "?" + params : ""));
  }
}

/** `opts.focusTarget`: for a farming task, start in its goal field. */
export async function open(key, push = true, opts = {}) {
  clearInterval(missionTimer);
  const version = ++requestVersion;
  if (!isOpen()) opener = document.activeElement?.closest("button, a, input, select");
  if (push) stack.push(key);
  const d = $("#drawer");
  d.hidden = false;
  $("#scrim").hidden = false;
  d.innerHTML = `<div class="drawer-top"><span class="grow"></span><button class="ghost icon" data-close>${icon("x")}</button></div>
    <div class="stack"><div class="skeleton" style="width:60%"></div><div class="skeleton"></div><div class="skeleton" style="width:80%"></div></div>`;
  d.querySelector("[data-close]").onclick = close;
  if (key.startsWith("syndicate:")) return openSyndicate(key, version);
  if (key.startsWith("task:")) return openTask(key, version, opts);
  let x;
  try {
    x = await api("item?key=" + encodeURIComponent(key) + "&actions=0");
  } catch (e) {
    if (version !== requestVersion) return;
    d.querySelector(".stack").innerHTML = `<div class="callout">${esc(e.message)}</div>`;
    return;
  }
  if (!canDisplay(x, version)) return;
  const body = x.kind === "item" ? item(x) : x.kind === "part" ? part(x) : x.kind === "drop"
    ? `<div class="dhead">${art(x.image, "xl")}<div class="grow"><h2>${esc(x.name)}</h2>
        ${x.task ? `<div class="row">${taskButton(x.task)}</div>` : ""}</div></div>${acquisition(x.name, x.drops, x.dropCoverage)}`
    : relic(x);
  const market = x.kind === "item" ? x.setSlug : x.slug;
  d.innerHTML = `<div class="drawer-top">
      ${stack.length > 1 ? `<button class="ghost" data-back>${icon("back")} Back</button>` : ""}
      <span class="grow"></span>
      ${market ? `<a class="btn ghost" href="https://warframe.market/items/${esc(market)}" target="_blank" rel="noopener">${icon("link")} warframe.market</a>` : ""}
      ${x.kind !== "drop" ? `<button class="ghost icon pin ${x.pinned ? "on" : ""}" data-pin title="${x.pinned ? "Unpin from the Overview" : "Pin to the Overview"}">${icon("star")}</button>` : ""}
      <button class="ghost icon" data-close title="Close (Esc)">${icon("x")}</button>
    </div>${body}${craftingUses(x)}`;
  hydrateIcons(d);
  wire(d, x, version);
  if (x.kind === "relic") {
    const panel = d.querySelector("[data-open-locations]");
    const link = d.querySelector("[data-fissures]");
    link.onclick = close;
    let rotation, previous, nextRead = 0, busy = false;
    const update = async () => {
      if (busy || version !== requestVersion) return;
      if (Date.now() >= nextRead) {
        nextRead = Date.now() + 60000;
        busy = true;
        try { rotation = await api("fissures/rotation"); }
        catch { rotation = { ...rotation, error: true }; }
        finally { busy = false; }
        if (version !== requestVersion) return;
        previous = null;
      }
      const count = activeMissions(rotation, x.era).length;
      if (count !== previous) { panel.innerHTML = openingLocations(rotation, x.era); previous = count; }
    };
    missionTimer = setInterval(update, 1000);
    void update();
  }
  // Keyboard users land in the drawer, on its close button.
  const target = opts.focusTarget === "sources" && d.querySelector("[data-acquisition]");
  (target || d.querySelector("[data-close]")).focus();
}

$("#scrim").onclick = close;

// ------------------------------------------------------------------ a syndicate

function craftingUses(x) {
  if (!x.craftingUses) return "";
  return `<div class="dsec"><h2>Used as a crafting ingredient</h2>${x.craftingUses.length
    ? `<div class="list">${x.craftingUses.map((use) => `<div class="list-row${use.detailKey ? " click" : ""}" ${use.detailKey ? `data-open="${esc(use.detailKey)}"` : ""}>
        ${art(use.image, "sm")}<div class="main"><div class="t">${esc(use.name)}</div><div class="s">Consumes ${fmt(use.count)} × ${esc(x.name)}${use.owned ? ` · ${fmt(use.owned)} owned` : ""}</div></div>${use.status ? statusPill(use.status) : ""}</div>`).join("")}</div>`
    : `<p class="muted">${x.craftingKnown ? "No known crafting recipes consume this item." : "Recipe data is unavailable; crafting uses cannot be determined yet."}</p>`}</div>`;
}

const syndicateArt = (url, px) => (url ? `<img class="gi" alt="" width="${px}" height="${px}" src="${esc(artUrl(url, px))}" onerror="this.remove()">` : "");

function exchanges(x) {
  if (!x.exchanges?.length) return "";
  const rows = x.exchanges.map(i => {
    const spare = i.have == null || i.keep == null ? null : Math.max(0, i.have - i.keep);
    const held = i.have == null ? "Held unknown" : `${fmt(i.have)} held`;
    const reserve = i.keep == null ? "" : ` / ${fmt(i.keep)} needed for ranks`;
    return `<div class="list-row"><div class="main"><div class="t">${esc(i.name)}</div>
      <div class="s">${fmt(i.each)} standing each / ${held}${reserve}</div></div>
      ${spare == null ? "" : `<span class="num ${spare ? "" : "muted"}">${fmt(spare)} spare</span>`}</div>`;
  }).join("");
  return `<div class="dsec"><h2>Hand-ins</h2><p class="muted">${x.known ? "Spare counts exclude what you need for all remaining ranks." : "Your rank is unknown. Save hand-ins for rank-ups until it syncs."}</p>
    <div class="list">${rows}</div></div>`;
}

export function syndicate(x) {
  const offers = x.offers || [];
  const priced = offers.filter((o) => o.available && o.perK != null);
  // What sells on warframe.market is the point here; the rest (cosmetics, consumables, parts that
  // cannot be traded) is folded away.
  const tradable = offers.filter((o) => o.slug);
  const other = offers.filter((o) => !o.slug);
  const row = (o) => `<div class="list-row ${o.available === false ? "dim" : ""}">${o.image ? art(o.image, "sm") : ""}
      <div class="main"><div class="t">${esc(o.name)}</div>
         <div class="s">${fmt(o.standing)} standing${!x.known || o.level > x.title ? ` / requires rank ${fmt(o.level)}` : ""}</div></div>
      <div style="text-align:right">${o.slug ? plat(o.price) : `<span class="faint">not tradable</span>`}
        ${o.perK != null ? `<div class="faint num" style="font-size:12.5px">${o.perK}p / 1k</div>` : ""}</div></div>`;
  const ranks = (x.ranks || []).filter((r) => r.level > 0).map((r) => `<div class="list-row ${r.level === x.title ? "here" : ""}">
      ${syndicateArt(r.icon, 28)}<div class="main"><div class="t">${esc(r.name)}</div></div><span class="faint num">rank ${r.level}</span></div>`).join("");
  const pool = x.pools?.find(p => p.key === x.pool);
  return `<div class="dhead">${syndicateArt(x.rankIcon || x.icon, 96)}<div class="grow">
      <h2>${esc(x.name)}</h2>
      <div class="row wrap"><span class="pill" style="${x.colour ? `color:${esc(x.colour)}` : ""}">${x.known ? esc(x.rankName) : "No rank recorded"}</span>
        ${x.known && x.atCap ? `<span class="pill gold">Rank cap met</span>` : ""}${x.known && x.full ? `<span class="pill warn">Full</span>` : ""}</div></div></div>
    <div class="kv">
      <div><span>Standing</span><b>${x.known ? fmt(x.standing) : "Unknown"}</b></div>
      <div><span>${x.known && x.title < 0 ? "To next rank" : "This rank"}</span><b>${!x.known ? "Unknown" : x.title < 0 ? fmt(Math.abs(x.progress)) : x.size ? `${fmt(x.progress)} / ${fmt(x.size)}` : "-"}</b></div>
      ${!offers.length && x.guide ? `<div><span>Left today</span><b>${pool?.read && Number.isFinite(pool.left) ? fmt(pool.left) : "Unknown"}</b></div>` :
        `<div><span>Best value</span><b>${priced.length ? `${priced[0].perK}p / 1k` : "–"}</b></div>`}
    </div>
    ${x.guide ? `<p class="muted">${esc(x.guide)}</p>` : ""}
    ${exchanges(x)}
    ${(x.allies || []).length ? `<div class="dsec"><h2>Standing earned here also changes</h2><div class="chips">${x.allies.map((a) =>
      `<span class="chip res ${a.share > 0 ? "owned" : ""}">${a.share > 0 ? "+" : "−"}${Math.abs(Math.round(a.share * 100))}% ${esc(a.name)}</span>`).join("")}</div></div>` : ""}
    ${!offers.length && x.guide ? "" : `<div class="dsec"><h2>What standing buys <span class="count">${tradable.length} tradable</span>${x.pricing ? ` <span class="muted" style="letter-spacing:0;text-transform:none;font-weight:400">pricing ${x.pricing}…</span>` : ""}</h2>
      <p class="muted" style="margin:-4px 0 8px;font-size:13px">${x.known ? "Offers at your rank appear first, sorted by platinum per 1,000 standing." : "Your rank is unknown. Each offer shows its rank requirement."}</p>
      <div class="list">${tradable.map(row).join("") || `<div class="muted">Nothing this syndicate offers sells on warframe.market.</div>`}</div>
      ${other.length ? `<details class="more"><summary>${other.length} more that cannot be traded</summary><div class="list">${other.map(row).join("")}</div></details>` : ""}</div>`}
    ${ranks ? `<div class="dsec"><h2>Ranks</h2><div class="list">${ranks}</div></div>` : ""}`;
}

async function openSyndicate(key, version, again = 0) {
  const d = $("#drawer");
  const scroll = again ? d.scrollTop : 0;
  const tag = key.slice("syndicate:".length);
  let x;
  try {
    x = await api("syndicate?tag=" + encodeURIComponent(tag));
  } catch (e) {
    if (version !== requestVersion) return;
    if (again) toast(e.message, true);
    else d.querySelector(".stack").innerHTML = `<div class="callout">${esc(e.message)}</div>`;
    return;
  }
  if (!canDisplay(x, version)) return;
  d.innerHTML = `<div class="drawer-top">
      ${stack.length > 1 ? `<button class="ghost" data-back>${icon("back")} Back</button>` : ""}
      <span class="grow"></span><button class="ghost icon" data-close title="Close (Esc)">${icon("x")}</button>
    </div>${syndicate(x)}`;
  hydrateIcons(d);
  d.querySelector("[data-close]").onclick = close;
  const back = d.querySelector("[data-back]");
  if (back) back.onclick = () => { stack.pop(); open(stack[stack.length - 1], false); };
  if (again) d.scrollTop = scroll;
  else d.querySelector("[data-close]").focus();
  // Prices arrive one by one from the market queue: look again while some are missing, for two
  // minutes at most.
  if (x.pricing && again < 30) {
    setTimeout(() => { if (version === requestVersion && isOpen()) openSyndicate(key, version, again + 1); }, 4000);
  }
}

// ------------------------------------------------------------------ a farming task

const taskButton = (t) => `<button data-board="${t.onBoard ? 0 : 1}" data-uid="${esc(t.uid)}">
  ${icon(t.onBoard ? "x" : "plus")} ${t.onBoard ? "Remove from farming" : "Add to farming"}</button>`;

const TASK_PILL = { missing: "bad", resources: "amber", done: "good" };

/** Puts a task on the farming board or takes it off; true when that worked. */
async function setOnBoard(uid, on, accountKey) {
  const ok = await act("manual/task", { accountKey, uid, onBoard: on }, on ? "Added to the farming board" : "Taken off the farming board");
  return !!ok;
}

/** Restore focus to the same control after a farming goal changes. */
function focusKey(el) {
  if (el.matches("[data-target]")) return "[data-target]";
  const label = el.getAttribute("aria-label");
  return label ? `[aria-label="${CSS.escape(label)}"]` : null;
}

async function openTask(key, version, opts = {}, again = false) {
  const d = $("#drawer");
  const scroll = again ? d.scrollTop : 0;
  const was = again && d.contains(document.activeElement) ? focusKey(document.activeElement) : null;
  let t;
  try {
    t = await api("task?uid=" + encodeURIComponent(key.slice("task:".length)));
  } catch (e) {
    if (version !== requestVersion) return;
    if (again) toast(e.message, true);
    else d.querySelector(".stack").innerHTML = `<div class="callout">${esc(e.message)}</div>`;
    return;
  }
  if (!canDisplay(t, version)) return;
  const market = t.item?.setSlug;
  d.innerHTML = `<div class="drawer-top">
      ${stack.length > 1 ? `<button class="ghost" data-back>${icon("back")} Back</button>` : ""}
      <span class="grow"></span>
      ${market ? `<a class="btn ghost" href="https://warframe.market/items/${esc(market)}" target="_blank" rel="noopener">${icon("link")} warframe.market</a>` : ""}
      <button class="ghost icon" data-close title="Close (Esc)">${icon("x")}</button>
    </div>${taskView(t)}`;
  hydrateIcons(d);
  wireTask(d, t, key, version);
  const goal = d.querySelector("[data-target]");
  if (again) {
    d.scrollTop = scroll;
    // The keyboard stays on the control just used.
    ((was && d.querySelector(was)) || d.querySelector("[data-close]")).focus({ preventScroll: true });
  } else if (opts.focusTarget && goal) { goal.focus(); goal.select(); }
  else d.querySelector("[data-close]").focus();
}

function taskView(t) {
  const awaitingCount = t.held?.known === false || (t.kind === "item" && !t.inventoryKnown);
  return `<div class="dhead">${t.image ? art(t.image, "xl") : ""}<div class="grow"><h2>${esc(t.name)}</h2>
      <div class="row wrap">${awaitingCount ? '<span class="pill">Awaiting inventory</span>' : `<span class="pill ${TASK_PILL[t.state] || ""}">${esc(t.craftParts ? "Craft components" : TASK_STATE[t.state] || t.state)}</span>`}<span class="pill">${esc(t.sub)}</span></div>
      ${awaitingCount ? "" : `<div class="task-line">${esc(t.note)}</div>`}</div></div>
    <div class="row wrap">
      ${t.kind === "item" ? `<button data-open="${esc(t.uid)}">Item details</button>` : ""}
      ${taskButton({ uid: t.uid, onBoard: t.onBoard })}
    </div>
    ${t.kind === "item" ? taskItem(t) : taskCount(t)}`;
}

// Dojo research isn't in the drop tables. Match the regular Volt recipe IDs
// explicitly so Volt Prime and other frames never inherit these directions.
// https://www.warframe.com/en/news/how-to-earn-volt-in-warframe
function blueprintSource(recipe) {
  return /^\/Lotus\/Types\/Recipes\/WarframeRecipes\/VOLT(?:Helmet|Chassis|Systems)Component$/.test(recipe?.result)
    ? "Get the blueprint from the Tenno Lab in your Clan Dojo." : "";
}

function partSources(p) {
  const hint = blueprintSource(p.recipe);
  const relics = p.relics || [];
  const drops = p.drops || [];
  if (!hint && !relics.length && !drops.length)
    return `<a class="part-source" href="${esc(wiki(p.name))}" target="_blank" rel="noopener">Check the wiki for sources</a>`;
  return `${hint ? `<div class="part-source">${hint}</div>` : ""}
    ${relics.length ? `<div class="chips">${relicChips(relics)}</div>` : ""}
    ${drops.length ? `<details class="more"><summary>Direct drops (${drops.length})</summary><div class="list">${dropRows(drops)}</div></details>` : ""}`;
}

const componentName = p => p.recipe ? p.name.replace(/ Blueprint$/i, "") : p.name;
function componentUse(p, item) {
  if (!p.recipe || componentName(p).startsWith(item.name + " ")) return "";
  return `<div class="component-use">${esc(item.name)} needs the finished ${esc(componentName(p))} for final assembly.</div>`;
}

function stockText(stock) {
  if (!stock) return "Awaiting inventory and Foundry sync";
  return [`${fmt(stock.built)} built`, stock.queued ? `${fmt(stock.queued)} in Foundry` : "",
    `${fmt(stock.blueprints)} blueprint${stock.blueprints === 1 ? "" : "s"}`].filter(Boolean).join(" &middot; ");
}

function craftStep(p) {
  const ingredients = p.recipe.ingredients;
  const outstanding = ingredients.filter(n => n.have != null && n.have < n.count * p.builds);
  const missing = outstanding.filter(n => n.have + (n.queued || 0) < n.count * p.builds);
  if (missing.length === 1) return `Needs ${esc(missing[0].name)}`;
  if (missing.length) return `${fmt(missing.length)} ingredients short`;
  if (outstanding.length) return "Ingredients in Foundry";
  return `${fmt(p.builds)} to craft`;
}

function isCollected(p) {
  return p.craftingCountKnown !== false && !p.recipeUnknown && (p.recipe
    ? p.recipe.stock?.built >= p.need : p.have - (p.crafting || 0) >= p.need);
}

function partStep(p, item) {
  const stock = p.recipe?.stock;
  const missing = p.toCollect ?? Math.max(0, p.need - p.have);
  const known = p.craftingCountKnown !== false && (!p.recipe || stock);
  const ready = isCollected(p);
  const summary = !known ? "Count unknown" : ready ? "Collected" : p.recipeUnknown ? "Check recipe"
    : missing ? `${fmt(missing)} ${stock ? (missing === 1 ? "blueprint" : "blueprints") : "more"} needed`
    : p.builds && stock ? craftStep(p) : "In Foundry";
  const quantity = stock ? stockText(stock) : known ? `${fmt(p.have - (p.crafting || 0))} held${p.crafting ? ` &middot; ${fmt(p.crafting)} in Foundry` : ""}` : "";
  return `<div class="part plan-part">
    <div class="step-title"><button type="button" class="item-link" data-open="${esc(p.uid)}">${esc(componentName(p))}</button>
      <span class="${!known ? 'muted' : ready ? 'lotus' : missing ? 'warn-text' : 'amber'}">${summary}</span></div>
    <div class="step-stock">${quantity ? quantity + " &middot; " : ""}${fmt(p.need)} required</div>
    ${componentUse(p, item)}
    ${known && missing ? partSources(p) : ""}
    ${p.recipe && known && p.builds ? `<details class="more"><summary aria-label="Recipe per build for ${esc(componentName(p))}">Recipe per build</summary>${recipeDetails(p.recipe, false)}</details>` : ""}
  </div>`;
}

function taskItem(t) {
  const x = t.item;
  if (t.state === "done" || t.finalInFoundry) return "";
  if (t.state === "pending" || !t.inventoryKnown)
    return `<p class="callout">Crafting steps will appear after inventory and Foundry sync.</p>`;
  const parts = x.parts || [];
  const collected = parts.filter(isCollected);
  function priority(p) {
    if (p.have >= p.need) return p.builds ? 4 : 5;
    if (p.relics?.some(r => r.owned && r.open)) return 0;
    if (p.relics?.some(r => !r.vaulted)) return 1;
    return p.drops?.length || blueprintSource(p.recipe) ? 2 : 3;
  }
  const steps = parts.filter(p => !isCollected(p)).sort((a, b) => priority(a) - priority(b));
  const materials = [...(t.materials || [])];
  if (t.credits?.need) materials.push({ name: "Credits", credits: true, count: t.credits.need, have: t.credits.have });
  const short = materials.filter(m => m.have != null && m.have + (m.queued || 0) < m.count);
  const queued = materials.filter(m => m.have != null && m.have < m.count && m.have + (m.queued || 0) >= m.count);
  const other = materials.filter(m => m.have == null || m.have >= m.count);
  return `${steps.length ? `<div class="dsec"><h2>Parts to finish</h2>
      ${!x.recipesAvailable ? `<p class="callout">Component recipes are unavailable. Check the Foundry before crafting.</p>` : ""}
      ${steps.map(p => partStep(p, x)).join("")}</div>` : ""}
    ${x.requires?.length ? `<div class="dsec"><h2>Equipment required</h2><div class="list">${x.requires.map((r) =>
      `<div class="list-row"><button class="item-link grow" data-open="${esc(r.uid)}">${esc(r.name)}</button>
      <span>${r.have == null ? "Owned count unknown" : `${fmt(r.have)} / ${fmt(r.count)} owned`}</span></div>`).join("")}</div></div>` : ""}
    ${short.length ? `<div class="dsec"><h2>Materials to collect</h2>
      <div class="list">${resourceRows(short)}</div></div>` : ""}
    ${queued.length ? `<div class="dsec"><h2>Ingredients in the Foundry</h2><div class="list">${resourceRows(queued)}</div></div>` : ""}
    ${other.length ? `<details class="more plan-extra"><summary>${short.length ? "Other crafting costs" : "Remaining crafting costs"} (${other.length})</summary>
      <div class="list">${resourceRows(other)}</div></details>` : ""}
    ${collected.length ? `<details class="more plan-extra"><summary>Collected parts (${collected.length})</summary>
      ${collected.map(p => partStep(p, x)).join("")}</details>` : ""}
    ${!parts.length && !materials.length && !x.requires?.length ? '<p class="muted">No recipe listed. Check item details for sources.</p>' : ""}`;
}

function taskCount(t) {
  const h = t.held || {};
  const ranks = (h.ranks || []).slice().sort((a, b) => b - a);
  const unranked = h.count - (t.kind === "arcane" ? ranks.reduce((s, r) => s + ((r + 1) * (r + 2)) / 2, 0) : ranks.length);
  const third = t.kind === "arcane" ? ["Rank reached", t.rank == null ? "–" : `${t.rank} / ${t.topRank}`]
    : t.kind === "mod" ? ["Highest rank held", ranks.length ? fmt(ranks[0]) : h.ranks == null || h.known === false ? "Unknown" : h.count ? "0" : "None"]
      : ["Still to farm", fmt(Math.max(0, t.target - h.count))];
  const byRank = new Map();
  for (const r of ranks) byRank.set(r, (byRank.get(r) || 0) + 1);
  const pieces = [...byRank].map(([r, n]) => `${fmt(n)} at rank ${r}`);
  if (unranked > 0) pieces.push(`${fmt(unranked)} unranked`);
  const heldAs = ranks.length ? `Held: ${pieces.join(", ")}.` : "";
  return `<div class="kv" style="margin-top:14px">
      <div><span>${t.kind === "resource" ? "Held" : "Copies held"}</span><b>${h.known === false ? "Unknown" : fmt(h.count)}</b></div>
      <div><span>Goal</span><b>${t.onBoard ? `<input type="number" class="goal" min="1" step="1" data-target value="${esc(t.target)}" aria-label="How many to hold">` : fmt(t.target)}</b></div>
      <div><span>${third[0]}</span><b>${h.known === false && t.kind !== "mod" ? "Unknown" : esc(third[1])}</b></div>
    </div>
    ${t.kind === "arcane" && t.topRank != null ? `<p class="muted" style="font-size:13px">${fmt(t.targetDefault)} copies fuse to rank ${t.topRank}, its top rank. ${esc(heldAs)}</p>` : heldAs ? `<p class="muted" style="font-size:13px">${esc(heldAs)}</p>` : ""}
    ${h.byHand ? `<p class="muted">Using a previously saved count until the next inventory sync.</p>` : ""}
    ${t.kind !== "resource" && t.inventoryKnown && h.known === false ? `<p class="muted">Waiting for a full count of ranked and unranked copies.</p>` : ""}
    ${acquisition(t.name, t.drops, t.dropCoverage)}`;
}

function wireTask(d, t, key, version) {
  const reload = () => { changed(); if (version === requestVersion) openTask(key, version, {}, true); };
  d.querySelector("[data-close]").onclick = close;
  const back = d.querySelector("[data-back]");
  if (back) back.onclick = () => { stack.pop(); open(stack[stack.length - 1], false); };
  for (const el of d.querySelectorAll("[data-open]")) {
    el.onclick = (e) => { e.stopPropagation(); if (el.dataset.relic) openRelic(el.dataset.relic); else open(el.dataset.open); };
  }
  const goal = d.querySelector("[data-target]");
  if (goal) goal.onchange = async () => {
    const text = goal.value.trim();
    // Cleared: back to the default (one copy, or an arcane's top rank).
    if (!goal.reportValidity()) return;
    const target = text === "" ? null : goal.valueAsNumber;
    if (!t.onBoard) { toast("Add it to the farming board first.", true); return; }
    if (await act("manual/task", { accountKey: t.accountKey, uid: t.uid, target })) reload();
  };
  const board = d.querySelector("[data-board]");
  if (board) board.onclick = async () => {
    const on = board.dataset.board === "1";
    if (!(await setOnBoard(t.uid, on, t.accountKey))) return;
    if (on) reload();
    else { changed(); close(); }
  };
}

function relicChips(relics) {
  return relics.map((r) => `<span class="chip ${r.vaulted ? "vaulted" : ""} ${r.open ? "open" : ""} ${r.owned ? "owned" : ""}" data-open="${esc(r.relic)}" data-relic="${esc(r.relic)}"
      title="${esc(r.rarity || "")}${r.chance != null ? ` · ${r.chance}% intact` : ""}${r.vaulted ? " · vaulted" : ""}${r.open ? " · fissure open now" : ""}">
      ${esc(r.relic)}${r.owned ? ` <b class="lotus">×${r.owned}</b>` : ""}</span>`).join("");
}

function wiki(name) {
  return `https://wiki.warframe.com/w/${encodeURIComponent(name.replace(/ /g, "_"))}`;
}

export function dropRows(drops) {
  return drops.map((d) => `<div class="list-row">
    <div class="main"><div class="t">${esc(d.location)}</div>
      <div class="s">${esc(d.item)}${d.mode ? ` · ${esc(d.mode)}` : ""}${d.rotation ? ` · rotation ${esc(d.rotation)}` : ""}${d.stage ? ` · ${esc(d.stage)}` : ""}${d.rarity ? ` · ${esc(d.rarity)}` : ""}</div></div>
    <span class="num" style="text-align:right">${d.chance}%${d.enemyDropChance != null ? `<div class="faint" style="font-size:12px">of ${d.enemyDropChance}% enemy ${esc(d.enemyDropKind || "blueprint")} drop</div>` : ""}</span></div>`).join("");
}

export function resourceRows(resources) {
  return resources.map(r => {
    const held = r.have == null ? "Count unknown" : `${fmt(r.have)} ${r.component ? "built" : "held"}`;
    const short = r.have == null ? 0 : r.count - r.have - (r.queued || 0);
    const source = r.credits ? "" : r.component ? `<button data-open="${esc(r.uid)}" aria-label="Recipe for ${esc(r.name)}">Recipe</button>`
      : r.drops?.length ? `<button data-open="${esc(`drop:${r.name}`)}">Sources</button>`
      : `<a href="${esc(wiki(r.name))}" target="_blank" rel="noopener">Wiki</a>`;
    return `<div class="list-row res-row">${r.credits ? '<img class="res-pic" alt="" src="icons/credits.png">'
      : r.image ? `<img class="res-pic" alt="" loading="lazy" decoding="async" src="${esc(artUrl(r.image, 34))}" onerror="this.style.visibility='hidden'">` : ""}
      <div class="main"><div class="t">${esc(r.name)}</div>
      ${r.forParts?.length ? `<div class="res-use">For ${esc(r.forParts.join(", "))}</div>` : ""}
      <div class="s">${held}${r.queued ? ` &middot; ${fmt(r.queued)} in Foundry` : ""} &middot; ${fmt(r.count)} required${short > 0 ? ` &middot; <span class="warn-text">${fmt(short)} short</span>` : ""}</div>
      ${r.have != null ? `<div class="bar thin ${short > 0 ? "warn" : "lotus"}"><i style="width:${Math.min(100, 100 * r.have / Math.max(1, r.count)).toFixed(0)}%"></i></div>` : ""}</div>
      ${source}</div>`;
  }).join("");
}

export function recipeDetails(recipe, heading = true) {
  const costs = [
    recipe.credits != null ? `${fmt(recipe.credits)} credits` : "",
    recipe.seconds != null ? `${fmt(recipe.seconds / 3600)} hours` : "",
    recipe.quantity > 1 ? `makes ${fmt(recipe.quantity)}` : "",
  ].filter(Boolean).join(" &middot; ");
  return `<div class="${heading ? "dsec" : "step-recipe"}">${heading ? "<h3>Recipe per build</h3>" : ""}
    ${costs ? `<div class="muted">${costs}</div>` : ""}
    ${recipe.ingredients.length ? `<div class="list">${resourceRows(recipe.ingredients)}</div>` : '<p class="muted">No ingredients listed.</p>'}</div>`;
}

function acquisition(name, drops, coverage, extra = "") {
  const rows = drops || [];
  const note = coverage?.available < coverage?.total
    ? `Some drop tables are unavailable (${coverage.available}/${coverage.total} loaded).`
    : "Drop tables do not include every purchase, quest or time-limited source.";
  return `<div class="dsec"><h2 data-acquisition tabindex="-1">Where to get it</h2>
    ${coverage?.available < coverage?.total ? `<p class="muted">${fmt(coverage.available)} of ${fmt(coverage.total)} drop tables loaded.</p>` : ""}
    ${extra}${rows.length ? `<div class="list">${dropRows(rows.slice(0, 8))}</div>
      ${rows.length > 8 ? `<details class="more"><summary>Show ${rows.length - 8} more sources</summary><div class="list">${dropRows(rows.slice(8))}</div></details>` : ""}`
      : extra ? "" : `<div class="muted">No matching direct drops in the available tables. Check any parts and the wiki for other sources.</div>`}
    <details class="more"><summary>Drop rates and coverage</summary><p class="muted">${esc(note)} Chances are per listed reward roll. Enemy chances are conditional on a mod or blueprint drop. <a href="https://drops.warframestat.us/" target="_blank" rel="noopener">WFCD drop tables</a></p></details>
    <a class="btn ghost" style="margin-top:8px" href="${esc(wiki(name))}" target="_blank" rel="noopener">${icon("link")} ${esc(name)} on the Warframe Wiki</a></div>`;
}

function itemPart(p, item) {
  const { recipe } = p;
  const stock = recipe?.stock;
  const source = stock && stock.built + stock.queued < p.need && !stock.blueprints ? blueprintSource(recipe) : "";
  const market = [
    p.price != null ? plat(p.price) : "", p.ducats ? duc(p.ducats) : "",
    p.vaulted ? '<span class="pill vaulted">Vaulted</span>' : ""
  ].filter(Boolean).join(" ");
  const exact = p.exactHeld != null && (p.craftingCountKnown === false || p.exactHeld !== p.have);
  const count = recipe ? `<b>${fmt(p.need)} required</b>` :
    `<b>${p.craftingCountKnown === false ? "Unknown" : fmt(p.have)} / ${fmt(p.need)}</b><small>for crafting</small>
      ${exact ? `<small>${fmt(p.exactHeld)} exact ${p.exactHeld === 1 ? "copy" : "copies"}</small>` : ""}`;
  return `<div class="part">
    <div class="top">${p.image ? art(p.image, "sm") : ""}
      <div class="grow"><button type="button" class="item-link" data-open="${esc(p.uid)}">${esc(componentName(p))}</button>
        ${market ? `<div class="meta">${market}</div>` : ""}</div>
      <div class="part-stock">${count}</div>
    </div>
    ${recipe ? `<div class="step-stock">${stockText(stock)}</div>${componentUse(p, item)}` : ""}
    ${source ? `<div class="part-source">${source}</div>` : ""}
    ${p.relics.length ? `<div class="chips">${relicChips(p.relics)}</div>` : ""}
    ${p.drops?.length ? `<details class="more"><summary>Where to get this part (${p.drops.length})</summary><div class="list">${dropRows(p.drops)}</div></details>` : ""}
  </div>`;
}

function item(x) {
  const pct = x.maxRank ? Math.round((x.rank / x.maxRank) * 100) : 0;
  const parts = x.parts.map(p => itemPart(p, x)).join("");
  return `<div class="dhead">${x.image ? art(x.image, "xl") : ""}<div class="grow">
      <h2>${esc(x.name)}</h2>
      <div class="row wrap">${statusPill(x.status)}<span class="pill">${esc(x.category)}</span>
        ${x.masteryReq ? `<span class="pill" title="Mastery rank ${x.masteryReq} to build or trade it">${gimg(ICON.mastery, 14)}MR ${x.masteryReq}</span>` : ""}
        ${x.vaulted ? `<span class="pill vaulted">Vaulted</span>` : ""}${x.building ? `<span class="pill lotus">In the foundry</span>` : ""}
        ${x.owned ? `<span class="pill good">Owned</span>` : ""}</div></div></div>
    <div class="kv">
      <div><span>Rank</span><b>${x.status === "unknown" ? "Unknown" : `${x.rank} / ${x.maxRank}`}</b></div>
      <div><span>Mastery</span><b>${x.status === "unknown" ? "Unknown" : `${fmt(x.points)} / ${fmt(x.maxPoints)}`}</b></div>
      <div><span>${x.isPrime ? "Set listing" : "Affinity"}</span><b>${x.isPrime ? plat(x.setPrice) : x.status === "unknown" ? "Unknown" : fmt(x.xp)}</b></div>
    </div>
    <div class="bar lotus" style="margin-top:10px"><i style="width:${pct}%"></i></div>
    <div class="row wrap item-actions">
      ${x.pendingBuild ? '<span class="pill">Build awaiting inventory sync</span>' : ""}
      ${x.task ? taskButton(x.task) : ""}
      ${x.disposition > 0 ? `<a href="#rivens?weapon=${encodeURIComponent(x.name)}" data-leave>Riven ranges</a>` : ""}
    </div>
    ${x.parts.length ? `<div class="dsec"><h2>Parts ${x.buildable ? `<span class="pill good" title="Check resources and equipment before crafting">parts collected</span>` : ""}</h2>${parts}</div>` : ""}
    ${x.requires.length ? `<div class="dsec"><h2>Also needs</h2><div class="list">${x.requires.map((r) => `
      <div class="list-row click" data-open="${esc(r.uid)}"><div class="main"><div class="t">${r.count > 1 ? `${r.count} × ` : ""}${esc(r.name)}</div></div>${r.status ? statusPill(r.status) : ""}</div>`).join("")}</div></div>` : ""}
    ${x.resources.length ? `<div class="dsec"><h2>Resources per build</h2><div class="list">${resourceRows(x.resources)}</div></div>` : ""}
    ${acquisition(x.name, x.drops, x.dropCoverage)}`;
}

function partCounts(x) {
  if (x.recipe && x.price == null && !x.ducats && !x.slug) return `<div class="kv">
      <div><span>Built</span><b>${fmt(x.recipe.stock?.built)}</b></div>
      <div><span>Blueprints</span><b>${fmt(x.recipe.stock?.blueprints)}</b></div>
      <div><span>In Foundry</span><b>${fmt(x.recipe.stock?.queued)}</b></div>
    </div>${x.recipe.stock ? "" : '<p class="muted">Awaiting inventory and Foundry sync.</p>'}`;
  return `<div class="kv">
      <div><span>Price</span><b>${plat(x.price)}</b></div>
      <div><span>Ducats</span><b>${x.ducats ? duc(x.ducats) : "–"}</b></div>
      <div><span>Exact copies held</span><b>${x.exactHeld == null ? "Unknown" : fmt(x.exactHeld)}</b>${x.savedCount ? "<small>Saved count</small>" : ""}</div>
    </div>
    ${x.recipe ? `<div class="step-stock">${stockText(x.recipe.stock)}</div>` : x.alternateHeld > 0 ? `<p class="muted">${fmt(x.alternateHeld)} alternate copies also count toward crafting.</p>` : ""}`;
}

function part(x) {
  const unknown = x.needed == null && x.usedIn.some(i => i.perSet > 0) ||
    x.craftingCountKnown === false && x.needed > 0;
  return `<div class="dhead">${x.image ? art(x.image, "xl") : ""}<div class="grow"><h2>${esc(x.name)}</h2>
      <div class="row wrap">${x.vaulted ? `<span class="pill vaulted">Vaulted</span>` : x.relics.length ? `<span class="pill good">Drops now</span>` : ""}
        ${unknown ? '<span class="pill">Set shortage unknown</span>' : x.needed > x.have ? `<span class="pill lotus">${fmt(x.needed - x.have)} short for sets</span>` : ""}</div></div></div>
    ${partCounts(x)}
    ${x.recipe ? recipeDetails(x.recipe) : !x.recipesAvailable ? `<p class="muted">Component recipes are unavailable; check the wiki.</p>` : ""}
    ${x.relics.length ? `<div class="dsec"><h2>Dropped by <span class="count">${x.relics.length}</span></h2><div class="list">${x.relics.map((r) => `
      <div class="list-row click" data-open="${esc(r.relic)}" data-relic="${esc(r.relic)}"><div class="main"><div class="t">${esc(r.relic)} Relic</div>
        <div class="s">${esc(r.rarity || "")}${r.chance != null ? ` · ${r.chance}% intact` : ""}${r.owned ? ` · you own ${r.owned}` : ""}</div></div>
        ${r.open ? `<span class="pill lotus">Fissure open</span>` : ""}${r.vaulted ? `<span class="pill vaulted">Vaulted</span>` : ""}</div>`).join("")}</div></div>` : ""}
    ${x.usedIn.length ? `<div class="dsec"><h2>Builds</h2><div class="list">${x.usedIn.map((i) => `
      <div class="list-row click" data-open="${esc(i.uid)}">${i.image ? art(i.image, "sm") : ""}<div class="main"><div class="t">${esc(i.name)}</div>${i.perSet > 0 ? `<div class="s">${fmt(i.perSet)} per set</div>` : ""}</div>${statusPill(i.status)}</div>`).join("")}</div></div>` : ""}
    ${acquisition(x.name, x.drops, x.dropCoverage, blueprintSource(x.recipe))}`;
}

function relic(x) {
  const counts = Object.keys(x.uids).map(ref => `<div><span>${esc(ref)}</span><b>${x.counts[ref] == null ? "Unknown" : fmt(x.counts[ref])}</b></div>`).join("");
  const pct = (v) => (v == null ? "?" : `${Math.round(v * 10) / 10}%`);
  const rows = x.rewards.map((r) => `<div class="list-row click" data-open="${esc(r.uid)}">${art(r.image, "sm")}
      <div class="main"><div class="t">${esc(r.name)}${x.needsCount && r.needed > r.have ? ` <span class="pill lotus">needed</span>` : ""}</div>
        <div class="s">${esc(r.rarity || "")} / ${pct(r.chance.Intact)} intact, ${pct(r.chance.Radiant)} radiant${r.perSet > 0 ? ` / ${fmt(r.perSet)} per set` : ""}${r.held != null ? ` / ${fmt(r.held)} held` : ""}</div></div>
      <div style="text-align:right">${plat(r.price)}<div>${duc(r.ducats)}</div></div></div>`).join("");
  return `<div class="dhead">${x.image ? art(x.image, "xl") : ""}<div class="grow"><h2>${esc(x.name)} Relic</h2>
      <button type="button" class="ghost" data-copy-relic="${esc(x.name)}" title="Copy the name for Warframe search">Copy name</button>
      <div class="row wrap">${era(x.era)}${x.vaulted ? `<span class="pill vaulted">Vaulted</span>` : ""}
        </div></div></div>
    <div class="kv">
      <div><span>Owned</span><b>${x.total == null ? "Unknown" : fmt(x.total)}</b></div>
      <div><span>Value radiant</span><b>${plat(x.ev.Radiant)}</b></div>
      <div><span>Value intact</span><b>${plat(x.ev.Intact)}</b></div>
    </div>
    <div class="dsec"><h2>Owned by refinement</h2><div class="kv refinement-counts">${counts}</div></div>
    <section class="dsec"><h2>Where to open it now</h2><div data-open-locations role="status">Checking fissures...</div>
      <a data-fissures href="#fissures?era=${encodeURIComponent(x.era)}">See compatible fissures</a></section>
    ${acquisition(`${x.name} Relic`, x.drops, x.dropCoverage, x.vaulted ? '<p class="muted">Vaulted. Listed acquisition sources may be time-limited.</p>' : "")}
    <div class="dsec"><h2>Rewards inside this relic</h2><div class="list">${rows}</div></div>`;
}

function wire(d, x, version) {
  const refresh = () => { changed(); if (version === requestVersion) open(x.key, false); };
  d.querySelector("[data-close]").onclick = close;
  for (const link of d.querySelectorAll("[data-leave]")) link.onclick = close;
  const back = d.querySelector("[data-back]");
  if (back) back.onclick = () => { stack.pop(); open(stack[stack.length - 1], false); };
  for (const el of d.querySelectorAll("[data-open]")) {
    el.onclick = (e) => { e.stopPropagation(); if (el.dataset.relic) openRelic(el.dataset.relic); else open(el.dataset.open); };
  }
  for (const button of d.querySelectorAll("[data-copy-relic]")) button.onclick = () => copyRelic(button.dataset.copyRelic);
  const pin = d.querySelector("[data-pin]");
  if (pin) pin.onclick = async () => {
    if (await act("manual/pin", { accountKey: x.accountKey, uid: x.key, pinned: !x.pinned }, x.pinned ? "Unpinned" : "Pinned to the Overview") && version === requestVersion) refresh();
  };
  const board = d.querySelector("[data-board]");
  if (board) board.onclick = async () => {
    if (await setOnBoard(board.dataset.uid, board.dataset.board === "1", x.accountKey) && version === requestVersion) refresh();
  };
}
