// Standing: every syndicate's rank and what the next one costs, how much standing is left today,
// and the medallions waiting to be handed in. A syndicate opens in the side panel with what its
// standing buys.

import { ago, artUrl, countdown, esc, fmt } from "../lib.js";
import * as drawer from "../drawer.js";

/** A picture from the game's files, already a full URL from the engine. */
export const sigil = (url, px, cls = "") => (url
  ? `<img class="gi ${cls}" alt="" width="${px}" height="${px}" loading="lazy" src="${esc(artUrl(url, px))}" onerror="this.remove()">`
  : "");

import { accountReport } from "../account-report.js";
import { compareNames } from "../catalog-order.mjs";

const SOURCE = { profile: "your profile", inventory: "the inventory read from the game" };

/** A rank's range is drawn as a bar; the event syndicate's last rank spans 494,000 and is no cap. */
const hasBar = (r) => !r.steps && r.size > 0 && r.size <= 200000;

/** "18,143 / 22,000", or for a negative rank how deep into it the account is. */
function amount(r) {
  if (!r.known) return "Standing unknown";
  if (r.steps) return `rank ${fmt(r.progress)} of ${fmt(r.size)}`;
  if (!r.size) return `${fmt(r.standing)} standing`;
  if (r.title < 0) return `${fmt(Math.abs(r.progress))} to next rank`;
  return `${fmt(r.progress)} / ${fmt(r.size)}`;
}

/** What to do next with this syndicate, as a pill. */
function status(r) {
  if (!r.known) return "";
  if (r.atCap) return `<span class="pill gold" title="Check the next rank for costs">Rank cap met</span>`;
  if (r.full) return `<span class="pill warn" title="Top rank and full standing: anything earned now is lost unless you spend some">Full</span>`;
  if (r.title < 0) return `<span class="pill warn">Hostile</span>`;
  return "";
}

function bar(r) {
  if (!r.known || !hasBar(r)) return "";
  const share = Math.max(0, Math.min(1, (r.title < 0 ? -r.progress : r.progress) / r.size));
  return `<div class="bar syn ${r.title < 0 ? "neg" : ""}" style="${r.colour ? `--syn:${esc(r.colour)}` : ""}"><i style="width:${(share * 100).toFixed(1)}%"></i></div>`;
}

/** The next rank's price, with what is held of each item. */
function nextRank(r) {
  if (!r.known || !r.next || r.steps) return "";
  const tau = r.region === "Tau";
  const items = (r.next.items || []).map(i => {
    const held = i.have == null ? "?" : fmt(i.have);
    const count = `${held} / ${fmt(i.count)}`;
    return `<span class="chip res ${i.have != null && i.have >= i.count ? "owned" : ""}" title="${i.have == null ? "Holdings unknown" : "You hold " + held}">
      ${i.image ? `<img alt="" width="20" height="20" src="${esc(artUrl(i.image, 20))}" onerror="this.remove()">` : ""}${count} ${esc(i.name)}</span>`;
  }).join("");
  const credits = !r.next.credits ? "" : tau ? `<span class="chip res">${fmt(r.next.credits)} Bits</span>`
    : `<span class="chip res"><img alt="Credits" width="20" height="20" src="icons/credits.png">${fmt(r.next.credits)}</span>`;
  return `<div class="next"><span class="sublabel">Next rank - ${esc(r.next.name)}</span>
    <div class="chips">${credits}${items || (credits ? "" : `<span class="faint">No cost listed</span>`)}</div></div>`;
}

function medallions(r) {
  const m = r.medallions || {};
  if (!m.standing) return "";
  const what = m.items.map((i) => `${fmt(i.count)} ${i.name}`).join(", ");
  return `<div class="medals" title="${esc(what)}">${fmt(m.standing)} in hand-ins${m.capped ? " / daily limit applies" : " / no daily limit"}</div>`;
}

function leftToday(pool) {
  return pool?.read && Number.isFinite(pool.left) ? pool.left : null;
}

function poolLeft(pool) {
  if (!pool) return "";
  const left = leftToday(pool);
  const shared = pool.key === "DailyAffiliation" ? "Shared / " : "";
  const text = left == null ? "Daily balance unknown" : left === 0 ? "capped today" : `${fmt(left)} left today`;
  return `<span class="${left === 0 ? "warn-text" : "muted"}" title="${esc(pool.name)}${pool.cap == null ? "" : ` / ${fmt(pool.cap)} daily cap`}">${shared}${text}</span>`;
}

function card(r, pool) {
  const group = r.kind === "faction" ? "Faction" : r.region;
  const rank = r.known ? esc(r.rankName) : "Rank unknown";
  const level = r.known && r.topRank && !r.steps ? ` (${fmt(r.title)}/${fmt(r.topRank)})` : "";
  const allies = (r.allies || []).map(a => {
    const share = (a.share > 0 ? "+" : "") + Math.round(a.share * 100) + "%";
    return `<span class="ally ${a.share > 0 ? "up" : "down"}">${share} ${esc(a.name)}</span>`;
  }).join("");
  return `<div class="syn-card ${r.known ? "" : "unmet"}" data-syn="${esc(r.tag)}" style="${r.colour ? `--syn:${esc(r.colour)}` : ""}">
      <div class="syn-head">${r.rankIcon || r.icon ? `<span class="sigil">${sigil(r.rankIcon || r.icon, 36)}</span>` : ""}
        <div class="grow"><button type="button" class="item-link name">${esc(r.name)}</button>
          <div class="rank">${group ? esc(group) + " / " : ""}${rank}${level}</div></div>
        ${status(r)}</div>
      <div class="syn-progress">${bar(r)}
        <div class="syn-nums"><span class="num">${amount(r)}</span>${poolLeft(pool)}</div></div>
      ${nextRank(r)}${medallions(r)}
      ${allies ? `<div class="allies">${allies}</div>` : ""}
      ${r.guide ? `<div class="muted syn-guide">${esc(r.guide)}</div>` : ""}
    </div>`;
}

function limits(s) {
  const summary = [
    s.cap ? `${fmt(s.cap)} per pool at MR ${fmt(s.masteryRank)}` : "Daily cap unknown",
    leftToday(s.focus) != null ? `${fmt(s.focus.left)} Focus left` : "",
    s.universal ? `${fmt(s.universal)} Universal Medallion${s.universal > 1 ? "s" : ""}` : "",
    s.reset ? `Reset in ${countdown(s.reset, "a moment")}` : ""
  ].filter(Boolean);
  const tile = p => {
    const left = leftToday(p);
    const bar = left != null && p.cap > 0 ? `<div class="bar thin lotus"><i style="width:${Math.max(0, Math.min(100, 100 * left / p.cap))}%"></i></div>` : "";
    return `<div class="pool"><div class="n">${esc(p.name)}</div><div class="v num">${left == null ? "Unknown" : fmt(left)}
      ${p.cap != null ? `<span class="faint"> / ${fmt(p.cap)}</span>` : ""}</div>${bar}</div>`;
  };
  return `<details class="standing-limits"><summary><b>Daily limits</b> <span>${summary.join(" / ")}</span></summary>
    <div class="pools">${s.pools.map(tile).join("")}${s.focus ? tile({ ...s.focus, name: "Focus" }) : ""}</div>
    ${s.universal ? '<p class="muted">Each Universal Medallion gives 1,000 standing at participating syndicates.</p>' : ""}
    </details>`;
}

function orderRows(rows, pools, order) {
  const score = r => {
    if (order === "daily") return -(leftToday(pools.get(r.pool)) ?? -1);
    if (order === "handins") return -(r.medallions?.standing || 0);
    if (order === "rank") {
      if (!r.known || r.steps || r.title < 0 || !r.size || r.full || (r.topRank != null && r.title >= r.topRank)) return Infinity;
      return Math.max(0, r.size - r.progress);
    }
    if (order === "tau") return Number(r.region !== "Tau");
    return 0;
  };
  return [...rows].sort((a, b) => score(a) - score(b) || compareNames(a.name, b.name) || compareNames(a.tag, b.tag));
}

function paint(view, s, params) {
  const review = params.get("show") === "review";
  const legacyTau = params.get("show") === "tau";
  const prior = view.querySelector?.("[data-syn-sort]")?.value;
  const expanded = view.querySelector?.(".standing-limits")?.open;
  const orders = [["name", "Name"], ["rank", "Closest to rank-up"], ["daily", "Most left today"], ["handins", "Most in hand-ins"]];
  if (legacyTau) orders.unshift(["tau", "Tau first"]);
  const order = orders.some(([id]) => id === prior) ? prior : orders[0][0];
  const ready = s.loaded && s.account;
  const rows = ready ? s.syndicates.filter(r => !review || (r.known && (r.atCap || r.full)) || r.medallions?.standing > 0) : [];
  const missing = review && ready ? [!s.syndicates.some(r => r.known) && "syndicate ranks", !s.inventoryKnown && "held medallions"].filter(Boolean) : [];
  const source = ready && s.asOf ? ` / ${SOURCE[s.source] || esc(s.source)}, ${ago(s.asOf)}` : "";
  const controls = `<div class="standing-controls"${ready ? "" : " hidden"} aria-label="Standing views" role="group">
    <a class="btn ghost" href="${review ? "#standing" : "#standing?show=review"}">${review ? "All syndicates" : "Rank-ups and hand-ins"}</a>
    <label>Sort by <select data-syn-sort>${orders.map(([id, name]) => `<option value="${id}"${id === order ? " selected" : ""}>${name}</option>`).join("")}</select></label></div>`;
  const message = !s.loaded ? '<p class="callout" role="status">Syndicate data is missing. <a href="#settings?section=advanced">Open Settings</a> and choose Re-download game data.</p>'
    : !s.account ? '<div class="empty"><b>No account yet</b>Start the game once, or link your account in <a href="#settings">Settings</a>.</div>'
    : missing.length ? `<p class="muted" role="status">Waiting for ${missing.join(" and ")} from this account.</p>`
    : !rows.length ? `<p class="empty">${review ? "No standing thresholds or held hand-ins in the current records." : "Waiting for syndicate data."}</p>`
    : s.syndicates.every(r => r.region === "Tau") ? '<p class="muted" role="status">Waiting for the rest of the syndicate data.</p>' : "";
  const pools = new Map((s.pools || []).map(p => [p.key, p]));
  const cards = value => orderRows(rows, pools, value).map(r => card(r, pools.get(r.pool))).join("");
  view.innerHTML = `<div class="page report-page standing-page"><div class="page-head"><div class="grow"><h1>Standing</h1>
    <p>${esc(s.account || "")}${source}</p></div>${controls}</div>
    ${ready ? limits(s) : ""}${message}<div class="syn-grid">${cards(order)}</div></div>`;
  const details = view.querySelector?.(".standing-limits");
  if (details && expanded) details.open = true;
  function bind() {
    for (const el of view.querySelectorAll("[data-syn]")) el.onclick = () => drawer.open("syndicate:" + el.dataset.syn);
  }
  bind();
  const select = view.querySelector?.("[data-syn-sort]");
  if (select) select.onchange = () => {
    view.querySelector(".syn-grid").innerHTML = cards(select.value);
    bind();
  };
}
export default accountReport("standing", "Standing", paint, s => JSON.stringify([s.account?.key, s.sources?.profile?.fetched,
  s.sources?.inventory?.baseline, s.sources?.inventory?.pendingSig, s.ready]));
