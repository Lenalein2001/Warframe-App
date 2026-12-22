import { api, art, debounce, duc, esc, fmt, plat } from "../lib.js";
import { accountReport, sectionNav } from "../account-report.js";
import { compareNames } from "../catalog-order.mjs";
import * as drawer from "../drawer.js";

const tabs = [["parts", "Prime part review"], ["prices", "Price check"]];
const header = tab => `<div class="page-head"><h1>Trade</h1></div>${sectionNav("market", "view", tabs, tab, "Trade views")}`;
let owner, filter = "all", sort = "value", priceQuery = "";
function drawParts(view, data) {
  if (owner !== data.accountKey) { filter = "all"; sort = "value"; owner = data.accountKey; }
  const rows = data.rows;
  const extra = rows.filter(r => r.spare > 0);
  const quoted = extra.filter(r => r.price != null);
  const ducatRows = extra.filter(r => r.ducats != null);
  const sum = (list, fn) => list.reduce((n, r) => n + fn(r), 0);
  const unverified = rows.filter(r => r.spare == null).length;
  const notice = data.pending ? "Extra counts are paused until pending inventory changes sync."
    : !data.complete ? "A complete inventory sync is needed to calculate extras." : !data.recipesKnown ? "Some farming recipes are missing. Extra counts are unavailable." : "";
  const pricedTotal = (valued, key, format) => notice || (!valued.length && (extra.length || unverified))
    ? "Unknown" : format(sum(valued, r => r.spare * r[key]));
  view.innerHTML = `<div class="page report-page trade-page">${header("parts")}
    ${notice ? `<p class="callout">${notice}</p>` : ""}
    <div class="tiles trade-summary"><div class="tile"><b>${notice || (unverified && !extra.length) ? "Unknown" : fmt(sum(extra, r => r.spare))}</b><span>confirmed extra copies</span></div>
    <div class="tile"><b>${pricedTotal(quoted, "price", plat)}</b><span>platinum in listed extras${extra.length ? ` (${quoted.length}/${extra.length} stacks priced)` : ""}</span></div>
    <div class="tile"><b>${pricedTotal(ducatRows, "ducats", fmt)}</b><span>ducats in valued extras${extra.length ? ` (${ducatRows.length}/${extra.length} stacks valued)` : ""}</span></div></div>
    <h2>Prime parts held</h2><p class="muted">Set needs, farming goals and copies to keep are reserved. Counts use the exact relic reward. Manual counts are marked for review.</p>
    <div class="catalog-tools trade-tools"><label>Show <select data-filter><option value="all">All held parts</option><option value="extra">Confirmed extras</option><option value="reserved">Reserved</option><option value="review">Unverified (${unverified})</option></select></label>
    <label>Sort by <select data-sort><option value="value">Total platinum</option><option value="ducats">Total ducats</option><option value="ratio">Ducats per platinum</option><option value="name">Name</option></select></label></div>
    <div class="table-wrap"><table class="table"><thead><tr><th>Part</th><th>Held</th><th>Keep target</th><th>Extra</th><th>Sell each</th><th>Ducats each</th><th>Ducats/p</th></tr></thead><tbody></tbody></table></div></div>`;
  const filterEl = view.querySelector("[data-filter]"), sortEl = view.querySelector("[data-sort]");
  filterEl.value = filter; sortEl.value = sort;
  const ratio = r => r.ducatsPerPlat ?? null;
  const value = r => {
    if (sort === "ratio") return ratio(r);
    const each = sort === "ducats" ? r.ducats : r.price;
    return notice || r.spare == null || each == null ? null : r.spare * each;
  };
  const extraCell = r => {
    if (r.spare == null || notice) return "Unverified";
    const total = value(r);
    if (!r.spare || total == null || (sort !== "value" && sort !== "ducats")) return fmt(r.spare);
    return `${fmt(r.spare)}<span class="trade-total">${sort === "value" ? plat(total) : duc(total)}</span>`;
  };
  const body = view.querySelector("tbody");
  const draw = () => {
    const visible = rows.filter(r => filter === "all" || (filter === "extra" ? r.spare > 0 : filter === "review" ? r.spare == null : r.reserve > 0));
    visible.sort((a,b) => (sort === "name" ? 0 : (value(b) ?? -1) - (value(a) ?? -1)) || compareNames(a.name, b.name));
    body.innerHTML = visible.map(r => `<tr><td><div class="row">${r.image ? art(r.image,"sm") : ""}<button type="button" class="item-link" data-open="${esc(r.uid)}">${esc(r.name)}</button>
      ${r.vaulted ? '<span class="pill vaulted">vaulted</span>' : ""}</div></td><td>${fmt(r.have)}${r.manual ? " (manual)" : ""}</td><td>${fmt(r.reserve)}</td>
      <td>${extraCell(r)}</td><td>${plat(r.price)}</td><td>${fmt(r.ducats)}</td><td>${fmt(ratio(r) == null ? null : Math.round(ratio(r)*10)/10)}</td></tr>`).join("")
      || '<tr><td colspan="7" class="muted">No matching parts in the current records.</td></tr>';
  };
  filterEl.onchange = () => { filter = filterEl.value; draw(); };
  sortEl.onchange = () => { sort = sortEl.value; draw(); };
  body.onclick = e => { const b = e.target.closest("[data-open]"); if (b) drawer.open(b.dataset.open); };
  draw();
}

function priceCheck(view) {
  view.innerHTML = `<div class="page report-page">${header("prices")}<div class="card"><div class="card-head"><h2>Market orders</h2></div>
    <input type="search" data-price-query placeholder="Search tradable items" aria-label="Search tradable items" value="${esc(priceQuery)}">
    <div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>Lowest sell</th><th>Highest buy</th><th>Ducats</th></tr></thead><tbody></tbody></table></div></div></div>`;
  const input = view.querySelector("[data-price-query]"), body = view.querySelector("tbody");
  const note = s => { body.innerHTML = `<tr><td colspan="4" class="muted">${esc(s)}</td></tr>`; };
  let generation = 0, retry;
  const load = async (q, version, attempt = 0) => {
    const current = () => version === generation && input.isConnected && input.value.trim() === q;
    if (!current() || q.length < 2) return;
    try {
      const rows = await api("search?q=" + encodeURIComponent(q));
      if (!current()) return;
      if (!rows.length) { note("No matching market items."); return; }
      const quote = (r, side) => r[side] != null ? plat(r[side]) : r.quoted != null ? "No orders" : r.pending && attempt < 20 ? "Loading..." : "Unavailable";
      body.innerHTML = rows.map(r => `<tr><td><a href="https://warframe.market/items/${encodeURIComponent(r.slug)}" target="_blank" rel="noopener">${esc(r.name)}</a>
        <a class="muted" href="https://wiki.warframe.com/w/${encodeURIComponent(r.name.replaceAll(" ", "_"))}" target="_blank" rel="noopener">Wiki</a></td>
        <td>${quote(r,"sell")}</td><td>${quote(r,"buy")}</td><td>${fmt(r.ducats)}</td></tr>`).join("");
      if (rows.some(r => r.pending) && attempt < 20) retry = setTimeout(() => load(q, version, attempt + 1), Math.min(5000, 1500 + 500 * attempt));
    } catch (e) { if (current()) note(e.message); }
  };
  const later = debounce(load, 250);
  input.oninput = () => {
    clearTimeout(retry); priceQuery = input.value; generation++;
    const q = priceQuery.trim(); note(q.length < 2 ? "Enter at least two characters." : "Looking up orders...");
    if (q.length >= 2) later(q, generation);
  };
  input.oninput();
}
const report = accountReport("trade/review", "Trade", drawParts, s => JSON.stringify([s.account?.key, s.sources?.inventory?.baseline, s.sources?.inventory?.pendingSig, s.tasks?.sig, s.ready]));
export default {
  id: "market", title: "Trade", icon: "market", aliases: ["Market", "Prices"],
  onState(s) { if (!location.hash.includes("view=prices")) report.onState(s); },
  render(view, params, app) { return params.get("view") === "prices" ? priceCheck(view) : report.render(view, params, app); }
};
