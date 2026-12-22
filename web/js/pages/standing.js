// Standing: every syndicate's rank and what the next one costs, how much standing is left today,
// and the medallions waiting to be handed in. A syndicate opens in the side panel with what its
// standing buys.

import { ago, artUrl, countdown, esc, fmt } from "../lib.js";
import * as drawer from "../drawer.js";

/** A picture from the game's files, already a full URL from the engine. */
export const sigil = (url, px, cls = "") => (url
  ? `<img class="gi ${cls}" alt="" width="${px}" height="${px}" loading="lazy" src="${esc(artUrl(url, px))}" onerror="this.remove()">`
  : "");

import { accountReport, sectionNav } from "../account-report.js";

const SOURCE = { profile: "your profile", inventory: "the inventory read from the game" };

/** A rank's range is drawn as a bar; the event syndicate's last rank spans 494,000 and is no cap. */
const hasBar = (r) => !r.steps && r.size > 0 && r.size <= 200000;

/** "18,143 / 22,000", or for a negative rank how deep into it the account is. */
function amount(r) {
  if (!r.known) return "Standing unknown";
  if (r.steps) return `rank ${fmt(r.progress)} of ${fmt(r.size)}`;
  if (!r.size) return `${fmt(r.standing)} standing`;
  if (r.title < 0) return `${fmt(r.progress)} of −${fmt(r.size)}`;
  return `${fmt(r.progress)} / ${fmt(r.size)}`;
}

/** What to do next with this syndicate, as a pill. */
function status(r) {
  if (r.known && r.atCap) return `<span class="pill gold" title="Check the next rank for costs">Standing requirement met</span>`;
  if (r.known && r.full) return `<span class="pill warn" title="Top rank and full standing: anything earned now is lost unless you spend some">Full - spend it</span>`;
  if (r.title < 0) return `<span class="pill warn">Hostile</span>`;
  if (!r.known) return `<span class="pill">No rank recorded</span>`;
  return "";
}

function bar(r) {
  if (!r.known || !hasBar(r)) return "";
  const share = r.title < 0 ? Math.min(1, -r.progress / r.size) : Math.max(0, Math.min(1, r.progress / r.size));
  return `<div class="bar syn ${r.title < 0 ? "neg" : ""}" style="${r.colour ? `--syn:${esc(r.colour)}` : ""}"><i style="width:${(share * 100).toFixed(1)}%"></i></div>`;
}

/** The next rank's price, with what is held of each item. */
function nextRank(r) {
  if (!r.next || r.steps) return "";
  const tau = r.region === "Tau";
  const items = (r.next.items || []).map(i => {
    const held = i.have == null ? "?" : fmt(i.have);
    const count = tau ? `${held} / ${fmt(i.count)}` : `${fmt(i.count)} ×`;
    return `<span class="chip res ${i.have != null && i.have >= i.count ? "owned" : ""}" title="${i.have == null ? "Holdings unknown" : "You hold " + held}">
      ${i.image ? `<img alt="" width="20" height="20" src="${esc(artUrl(i.image, 20))}" onerror="this.remove()">` : ""}${count} ${esc(i.name)}</span>`;
  }).join("");
  const credits = !r.next.credits ? "" : tau ? `<span class="chip res">${fmt(r.next.credits)} Bits</span>`
    : `<span class="chip res"><img alt="Credits" width="20" height="20" src="icons/credits.png">${fmt(r.next.credits)}</span>`;
  return `<div class="next"><span class="sublabel">${r.atCap ? "Rank up to" : "Next"}: ${esc(r.next.name)}</span>
    <div class="chips">${credits}${items || (credits ? "" : `<span class="faint">no cost listed</span>`)}</div></div>`;
}

function medallions(r) {
  const m = r.medallions || {};
  if (!m.standing) return "";
  const what = m.items.map((i) => `${fmt(i.count)} ${i.name}`).join(", ");
  return `<div class="medals" title="${esc(what)}">${fmt(m.standing)} standing in hand-ins you hold${m.capped ? " · counts toward the daily limit" : " · not limited daily"}</div>`;
}

function poolLeft(r, pools) {
  const p = pools.find((x) => x.key === r.pool);
  if (!p || p.left == null) return "";
  return `<span class="${p.left === 0 ? "warn-text" : "muted"}" title="${esc(p.name)}: ${fmt(p.left)}${p.cap == null ? "" : ` of ${fmt(p.cap)}`} left today">${p.left === 0 ? "capped today" : `${fmt(p.left)} left today`}</span>`;
}

function factionRow(r, pools) {
  const allies = (r.allies || []).map((a) => `<span class="ally ${a.share > 0 ? "up" : "down"}" title="Standing gained here gives ${esc(a.name)} ${a.share > 0 ? "+" : ""}${Math.round(a.share * 100)}%">${a.share > 0 ? "+" : "−"}${esc(a.name)}</span>`).join("");
  return `<div class="list-row click syn-row" data-syn="${esc(r.tag)}">
      <span class="sigil">${sigil(r.rankIcon || r.icon, 40)}</span>
      <div class="main"><div class="t"><button type="button" class="item-link">${esc(r.name)}</button> <span class="muted" style="font-weight:400">· ${r.known ? esc(r.rankName) : "Rank unknown"}</span></div>
        ${bar(r)}<div class="s">${amount(r)}${allies ? ` · <span class="allies">${allies}</span>` : ""}</div></div>
      <div class="side">${status(r)}</div></div>`;
}

function card(r, pools) {
  return `<div class="syn-card ${r.known ? "" : "unmet"}" data-syn="${esc(r.tag)}" style="${r.colour ? `--syn:${esc(r.colour)}` : ""}">
      <div class="syn-head">${r.rankIcon || r.icon ? `<span class="sigil">${sigil(r.rankIcon || r.icon, 44)}</span>` : ""}
        <div class="grow"><button type="button" class="item-link name">${esc(r.name)}</button><div class="rank">${r.known ? esc(r.rankName) : "Rank unknown"}${r.known && r.topRank && !r.steps ? ` <span class="faint">· rank ${r.title} of ${r.topRank}</span>` : ""}</div></div>
        ${status(r)}</div>
      ${bar(r)}
      <div class="row spread syn-nums"><span class="num">${amount(r)}</span>${poolLeft(r, pools)}</div>
      ${nextRank(r)}${medallions(r)}
      ${r.guide ? `<div class="muted">${esc(r.guide)}</div>` : ""}
    </div>`;
}

function pools(s) {
  const tile = p => {
    const known = p.read && p.left != null;
    const bar = known && p.cap > 0 ? `<div class="bar thin lotus"><i style="width:${Math.max(0, Math.min(100, 100 * p.left / p.cap))}%"></i></div>` : "";
    return `<div class="pool"><div class="n">${esc(p.name)}</div><div class="v num">${known ? fmt(p.left) : "Unknown"}
      ${p.cap != null ? `<span class="faint"> / ${fmt(p.cap)}</span>` : ""}</div>${bar}</div>`;
  };
  return `<div class="pools">${s.pools.map(tile).join("")}${s.focus ? tile({ ...s.focus, name: "Focus" }) : ""}</div>`;
}

function render(s, show) {
  if (!s.loaded) return `<div class="callout" role="status">Syndicate data is missing. <a href="#settings?section=advanced">Open Settings</a> and choose Re-download game data.</div>`;
  if (!s.account) return `<div class="empty"><b>No account yet</b>Start the game once, or link your account in <a href="#settings">Settings</a>.</div>`;
  if (show === "review") {
    const rows = s.syndicates.filter(r => (r.known && (r.atCap || r.full)) || r.medallions?.standing > 0);
    const missing = [!s.syndicates.some(r => r.known) && "syndicate ranks", !s.inventoryKnown && "held medallions"].filter(Boolean);
    const note = missing.length ? `<p class="muted" role="status">Waiting for ${missing.join(" and ")} from this account.</p>` : "";
    return note + (rows.length ? `<div class="syn-grid">${rows.map(r => card(r, s.pools)).join("")}</div>`
      : note ? "" : '<p class="empty">No standing thresholds or held hand-ins in the current records.</p>');
  }
  const tau = s.syndicates.filter(r => r.region === "Tau");
  const tauCards = tau.length ? `<h2 class="tau-title">Tau</h2><div class="syn-grid tau-grid">${tau.map(r => card(r, s.pools)).join("")}</div>` : "";
  if (show === "tau") return tauCards + `<p class="muted">Daily Standing resets in ${countdown(s.reset, "a moment")}. Select a syndicate to see what to keep for rank-ups.</p>`;
  const factions = s.syndicates.filter((r) => r.kind === "faction");
  const shared = s.pools.find((p) => p.key === "DailyAffiliation");
  const nightwave = s.syndicates.filter((r) => r.kind === "nightwave");
  const others = s.syndicates.filter((r) => r.kind === "other" && r.region !== "Tau");
  const ready = s.syndicates.filter((r) => r.known && r.atCap);
  const full = s.syndicates.filter((r) => r.known && r.full);
  const tips = [
    ready.length ? `<b>Standing requirement met:</b> ${ready.map((r) => esc(r.name)).join(", ")}.` : "",
    full.length ? `<b>Full at the top rank:</b> ${full.map((r) => esc(r.name)).join(", ")} - spend standing there before earning more.` : "",
    s.universal ? `You hold <b>${fmt(s.universal)} Universal Medallion${s.universal > 1 ? "s" : ""}</b> (1,000 standing each, for any of several syndicates).` : "",
  ].filter(Boolean);
  return `
    <div class="card"><div class="card-head"><h2>Left today</h2><span class="grow"></span>
        <span class="muted">resets in ${countdown(s.reset, "a moment")}</span></div>
      ${s.cap ? `<p class="muted" style="margin:-4px 0 12px;font-size:13.5px">${fmt(s.cap)} standing a day in each pool at MR ${s.masteryRank} (16,000 + 500 per rank).${s.asOf ? ` As of ${SOURCE[s.source] || esc(s.source)}, ${ago(s.asOf)}.` : ""}</p>` : `<p class="muted" style="margin:-4px 0 12px">Your mastery rank is not known yet, so the daily limits are not either.</p>`}
      ${pools(s)}
      ${tips.length ? `<div class="hint" style="margin-top:14px;display:block">${tips.join("<br>")}</div>` : ""}</div>
    ${tauCards}
    ${s.syndicates.length === tau.length ? `<p class="muted" role="status">Waiting for the rest of the syndicate data.</p>` : ""}
    <div class="world-section-grid">
      ${factions.length ? `<div class="card"><div class="card-head"><h2>Faction syndicates</h2><span class="grow"></span>
          <span class="${shared?.left === 0 ? "warn-text" : "muted"}" style="font-size:13px">${shared?.left == null ? "one shared daily pool" : shared.left === 0 ? "shared pool capped today" : `${fmt(shared.left)} left today, shared`}</span></div>
        <div class="list">${factions.map((r) => factionRow(r, s.pools)).join("")}</div></div>` : ""}
      ${nightwave.map((r) => `<div class="card"><div class="card-head"><h2>Nightwave</h2></div>${card(r, s.pools)}</div>`).join("")}
    </div>
    ${others.length ? `<h2 style="margin:22px 0 12px">Syndicates</h2>
    <div class="syn-grid">${others.map((r) => card(r, s.pools)).join("")}</div>` : ""}`;
}

function paint(view, s, params) {
  const show = ["tau", "review"].includes(params.get("show")) ? params.get("show") : "all";
  view.innerHTML = `<div class="page report-page"><div class="page-head"><div><h1>Standing</h1><p>${esc(s.account || "")}</p></div></div>
    ${sectionNav("standing", "show", [["all", "All syndicates"], ["tau", "Tau"], ["review", "Thresholds and hand-ins"]], show, "Standing views")}
    ${render(s, show)}</div>`;
  for (const el of view.querySelectorAll("[data-syn]")) el.onclick = () => drawer.open("syndicate:" + el.dataset.syn);
}
export default accountReport("standing", "Standing", paint, s => JSON.stringify([s.account?.key, s.sources?.profile?.fetched,
  s.sources?.inventory?.baseline, s.sources?.inventory?.pendingSig, s.ready]));
