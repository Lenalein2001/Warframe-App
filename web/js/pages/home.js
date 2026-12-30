// Overview: who you are, what to do next, and what is going on in the world.

import { $, act, ago, api, art, countdown, duc, era, esc, fmt, icon, plat } from "../lib.js";
import * as drawer from "../drawer.js";
import { ICON, PORTRAIT, arbTier, cycleTile, factionIcon, foeName, gimg, mrBadge } from "../game.js";
import { sigil } from "./standing.js";
import { activeMissions, hasFissureFilter, levelLabel, missionKind } from "../relic-locations.js";
import { jobState, orderedJobs } from "../foundry-queue.js";
import { rewardLeaders } from "../reward-values.mjs";



function hero(S, currencies) {
  const m = S.mastery || {};
  // The rank held: from an imported inventory, else the log's badge (a band such as 16-18 for
  // higher ranks). XP proves nothing about it: every rank needs its test, and bundles hand out
  // mastery-locked gear early.
  const mr = S.masteryRank;
  const top = S.masteryRankMax ?? mr;
  const shown = mr == null ? "?" : top !== mr ? `${mr}-${top}` : `${mr}`;
  const share = m.possible ? Math.min(1, (m.points || 0) / m.possible) : 0;
  const cur = currencies || {};
  const purse = [["platinum", "Platinum", cur.platinum], ["ducats", "Ducats", cur.ducats],
    ["endo", "Endo", cur.endo], ["credits", "Credits", cur.credits]]
    .filter(([, , v]) => v != null)
    .map(([k, label, v]) => `<div class="cur"><img class="ci" alt="" src="icons/${k}.png"><div><b>${fmt(v)}</b><span>${label}</span></div></div>`).join("");
  const rankName = (r) => (r > 30 ? `Legendary ${r - 30}` : `MR ${r}`);
  const ringTitle = mr == null ? "Mastery rank unavailable" : "Mastery rank";
  // m.total is the mastery XP of the game's profile screen: gear, star chart, Steel Path and
  // intrinsics. m.rank is the rank that much XP reaches once the tests are passed.
  const src = m.sources || {};
  const breakdown = [["Gear", src.gear], ["Star chart", src.starChart], ["Steel Path", src.steelPath],
    ["Railjack intrinsics", src.railjack], ["Drifter intrinsics", src.drifter]]
    .filter(([, v]) => v).map(([label, v]) => `${label} ${fmt(v)}`).join(" · ");
  const toNext = m.nextAt > m.total && Number.isFinite(m.rank)
    ? `<b>${fmt(m.nextAt - m.total)}</b> more for ${rankName(m.rank + 1)}.` : "";
  let hint = "";
  if (m.lacks === "profile") {
    hint = `Gear XP only. Star chart and Intrinsics appear when account progress is available.`;
  } else if (m.lacks === "starChart") {
    hint = `Star chart data is unavailable. Its XP is missing from this total.`;
  } else if (Number.isFinite(m.rank) && (mr == null || m.rank > top)) {
    hint = `You have enough XP for <b>${rankName(m.rank)}</b>. ${toNext}`;
  } else if (m.rank === top) {
    hint = toNext;
  }
  // The window shows one account while the game plays another: say so, with a way back.
  const other = S.account.logName && !S.account.playing
    ? `<div class="hint warn">${icon("home")}<span><b>${esc(S.account.logName)}</b> is logged in to the game; this is ${esc(S.account.name)}.</span>
        <button class="ghost" data-show-game>Show ${esc(S.account.logName)}</button></div>` : "";
  return `${other}<div class="card hero">
    <div class="mr-badge" title="${ringTitle}">
      ${gimg(mr == null ? ICON.mastery : mrBadge(top), 116)}
      <b>${mr == null ? "?" : `MR ${shown}`}</b><span>Mastery rank</span>
    </div>
    <div class="grow">
      <h1>${esc(S.account.name || "Tenno")}</h1>
      ${m.known && S.total > 0 ? `<div class="facts">
        <span><b>${fmt(S.mastered)}</b> of ${fmt(S.total)} mastered</span>
        <span><b>${fmt(S.total - S.mastered)}</b> to go</span>
        <span title="${esc(breakdown)}"><b>${fmt(m.total)}${m.lacks ? "+" : ""}</b> mastery XP</span>
      </div>
      <div class="row mastery-share">
        <div class="bar grow"><i style="width:${(share * 100).toFixed(1)}%"></i></div>
        <span class="muted num" style="font-size:12.5px">${(share * 100).toFixed(1)}% of all item mastery · ${fmt((m.possible || 0) - (m.points || 0))} points left in gear</span>
      </div>
      ${hint ? `<div class="hint">${icon("mastery")}<span>${hint}</span></div>` : ""}
      ${breakdown && !m.lacks ? `<div class="muted num" style="font-size:12.5px;margin-top:6px">${esc(breakdown)}</div>` : ""}` : `<p class="muted">${m.known ? "Waiting for the equipment catalog." : "Waiting for a profile or inventory sync to show mastery progress."}</p>`}
    </div>
    ${purse ? `<div class="purse">${purse}</div>` : ""}
  </div>`;
}

export function crackNow(data) {
  const groups = new Map();
  const active = activeMissions(data);
  const tracked = active.filter(f => f.tracked);
  const matches = data?.available && hasFissureFilter(data.filter) ? `<div class="list">
    <a class="route-link" href="#fissures">Tracked fissures (${tracked.length})</a>
    ${tracked.slice(0, 3).map(f => `<div class="list-row"><div class="main">
      <div class="t">${esc(f.tier)} ${esc(f.mission)} - ${esc(f.node)}</div>
      <div class="s">${[missionKind(f), levelLabel(f)].filter(Boolean).join(" / ")}</div></div>
      <span class="num">${countdown(f.expiry, "ending")}</span></div>`).join("")}</div>` : "";
  for (const f of active) {
    if (!f.relics?.owned || !f.relics.best) continue;
    const key = `${f.tier}|${missionKind(f)}`;
    if (!groups.has(key)) groups.set(key, { tier: f.tier, mode: missionKind(f), best: f.relics.best, owned: f.relics.owned, missions: [] });
    groups.get(key).missions.push(f);
  }
  const rows = [...groups.values()]
    .sort((a, b) => (b.best.needs || 0) - (a.best.needs || 0) || (b.best.ev || 0) - (a.best.ev || 0))
    .slice(0, 6);
  if (!rows.length) {
    return matches + `<p class="muted">${!data?.available ? "Fissure schedule unavailable." : !data.inventoryKnown ? "An inventory sync is needed to match your relics." : "No active mission matches your owned relics."}</p>`;
  }
  return matches + `<div class="list">${rows.map((g) => `<div class="list-row click" data-relic="${esc(g.best.name)}">
      ${art(g.best.image, "sm")}${era(g.tier)}<div class="main"><div class="t"><button type="button" class="item-link">${esc(g.best.name)} Relic</button>${g.mode !== "Normal" ? ` <span class="pill">${g.mode}</span>` : ""}
          <span class="muted" style="font-weight:400;font-size:13px"> · ${g.best.needs ? `${g.best.needs} needed drops · ` : ""}${plat(g.best.ev)} radiant</span></div>
        <div class="s">${g.missions.map((f) => `${esc(f.mission)} <span class="faint">(${esc(f.node.replace(/ \(.*\)$/, ""))}, ${countdown(f.expiry, "ending")})</span>`).join(" · ")}</div></div>
      <span class="faint num" style="font-size:12.5px">${fmt(g.owned)} ${g.tier === "Omnia" ? "relics" : esc(g.tier)}</span>
    </div>`).join("")}</div>`;
}

const rewardBatch = 5;
const rewardKey = drop => drop.pickKey ?? drop.uid;
const pickedDrop = screen => screen.picked ? screen.drops.find(d => rewardKey(d) === screen.picked) : null;

function rewardTotals(picks) {
  if (picks.length < 2) return "";
  const items = new Map();
  for (const drop of picks) {
    const name = drop.quantity > 1 ? drop.name.replace(/^\d+X\s+/i, "") : drop.name;
    const item = items.get(drop.uid) ?? { name, count: 0 };
    item.count += drop.quantity ?? 1;
    items.set(drop.uid, item);
  }
  return `<details class="more" data-reward-totals><summary>Item totals (${fmt(items.size)})</summary>
    <div class="reward-totals">${[...items].map(([uid, item]) =>
      `<button type="button" class="ghost" data-part="${esc(uid)}"><b class="num">${fmt(item.count)}x</b> ${esc(item.name)}</button>`).join("")}</div></details>`;
}

export function rewards(h, limit = rewardBatch) {
  const entries = h?.entries || [];
  if (!entries.length) return '<p class="muted">No relic rewards scanned in the last 24 hours.</p>';
  // One pick per screen, even if squadmates offered the same drop.
  const picks = entries.map(pickedDrop).filter(Boolean);
  const quoted = picks.filter(d => d.price != null);
  const value = quoted.reduce((total, d) => total + d.price, 0);
  const coverage = quoted.length > 0 && quoted.length < picks.length ? ` (${fmt(quoted.length)} of ${fmt(picks.length)} priced)` : "";
  const head = `<div class="tiles">
      <div class="tile"><b>${fmt(picks.length)} / ${fmt(entries.length)}</b><span>picks recorded</span></div>
      <div class="tile"><b>${quoted.length ? plat(value) : picks.length ? "No quotes" : "-"}</b><span>rewards at scan prices${coverage}</span></div></div>`;
  const pickButton = (e, d, picked) => {
    if (!e.account || !e.id) return "";
    const key = rewardKey(d);
    return `<button type="button" class="ghost" data-pick="${esc(key)}" data-screen="${esc(e.id)}" data-account="${esc(e.account)}" data-previous="${esc(e.picked)}"
          aria-label="${esc((picked ? "Clear pick of " : "Mark as picked: ") + d.name)}" aria-pressed="${picked}">${picked ? "Picked" : "Pick"}</button>`;
  };
  const row = e => {
    const leaders = rewardLeaders(e.drops);
    const selected = pickedDrop(e);
    const offer = d => {
      const top = leaders(d);
      const quote = d.price == null ? '<span class="muted">No quote</span>'
        : `<span class="${top.price ? "top-price" : ""}" title="${top.price ? "Highest known platinum quote" : "Platinum"}">${plat(d.price)}</span>`;
      const ducats = d.ducats > 0 ? `<span class="${top.ducats ? "top-ducats" : ""}" title="${top.ducats ? "Highest known ducat value" : "Ducats"}">${duc(d.ducats)}</span>` : "";
      return `<div class="reward-choice">
          <button type="button" class="reward-detail" data-part="${esc(d.uid)}">
            <span class="reward-name">${esc(d.name)}</span>
            <span class="reward-values">${quote}${ducats}${d.needed === true ? '<span class="reward-needed">Needed at scan</span>' : ""}</span>
          </button>${pickButton(e, d, d === selected)}</div>`;
    };
    const others = e.drops.filter(d => !selected || rewardKey(d) !== e.picked);
    const offers = `<div class="reward-offers">${others.map(offer).join("")}</div>`;
    const status = selected ? (e.automatic ? "Matched from inventory" : "Picked manually")
      : e.awaitingSync ? "Awaiting inventory sync" : e.account && e.id ? "Choose your reward" : "Pick unknown";
    return `<div class="list-row reward-screen">
      <div class="row wrap spread muted num"><span>${status}</span><span>${ago(e.t)}</span></div>
      ${selected ? offer(selected) : offers}
      ${selected && others.length ? `<details class="more" data-offers="${esc(e.id)}"><summary>Other offers (${others.length})</summary>${offers}</details>` : ""}</div>`;
  };
  const remaining = entries.length - limit;
  return head + rewardTotals(picks) + `<div class="list">${entries.slice(0, limit).map(row).join("")}</div>`
    + (remaining > 0 ? `<button type="button" class="ghost" data-more-rewards>Show older rewards (${fmt(remaining)} more)</button>` : "");
}

function worldCard(w) {
  if (!w || w.error && !w.cycles) return `<div class="empty"><b>World state unavailable</b>${esc(w?.error || "")}</div>`;
  const baro = w.baro || {};
  const arb = w.arbitration?.current;
  return `<div class="cycles scenic small">${(w.cycles || []).map((c) => cycleTile(c, false)).join("")}</div>
    <div class="list" style="margin-top:8px">
      <div class="list-row">${gimg(PORTRAIT.baro, 30, "portrait mini")}<span class="grow">Baro Ki'Teer${baro.location ? ` <span class="muted">· ${esc(baro.location)}</span>` : ""}</span>
        <span class="${baro.active ? "lotus" : "muted"}">${baro.active ? `here for ${countdown(baro.expiry, "leaving")}` : baro.activation ? `arrives in ${countdown(baro.activation, "now")}` : "Schedule unavailable"}</span></div>
      ${arb ? `<a class="list-row click plain" href="#world">${gimg(factionIcon(arb.faction), 22, "", foeName(arb.faction))}
        <span class="grow">Arbitration <span class="muted">· ${esc(arb.mission)}, ${esc(arb.node)}</span></span>
        ${arbTier(arb.tier)}<span class="muted">${countdown(arb.end)}</span></a>` : ""}
      <div class="list-row"><span class="grow">Daily reset</span><span class="muted">${countdown(w.resets?.daily)}</span></div>
      <div class="list-row"><span class="grow">Weekly reset</span><span class="muted">${countdown(w.resets?.weekly)}</span></div>
    </div>`;
}

function foundry(S) {
  const f = S.foundry || [];
  if (!f.length) return `<p class="muted">${S.foundryKnown ? "No queued builds." : "Foundry queue unavailable in the current inventory."}</p>`;
  return `<div class="list">${orderedJobs(f).slice(0,5).map(({job:x,state}) => `<div class="list-row ${x.known ? "click" : ""}" ${x.known ? `data-part="${esc(x.uid)}"` : ""}>${x.image ? art(x.image, "sm") : ""}
      <div class="main"><div class="t">${x.known ? `<button type="button" class="item-link">${esc(x.name)}</button>` : esc(x.name)}</div></div>
      ${state === "ready" ? '<span class="pill good">Ready to collect</span>' : state === "untimed" ? '<span class="muted">Timer unknown</span>' : countdown(x.done,"Ready to collect")}
    </div>`).join("")}</div>${f.length > 5 ? `<a href="#foundry">View all ${fmt(f.length)} jobs</a>` : ""}`;
}

/** Today's standing: the pools already used today, rank-ups waiting, and the reset. */
function standingCard(s) {
  if (!s || !s.loaded) return `<div class="empty"><b>Waiting for syndicate data</b></div>`;
  if (!s.account) return `<div class="empty"><b>No account yet</b>Start the game once.</div>`;
  const used = s.pools.filter((p) => p.left != null && p.cap && p.left < p.cap);
  const rows = used.length ? used : s.pools.filter((p) => p.key === "DailyAffiliation");
  const ready = s.syndicates.filter((r) => r.atCap || r.full);
  const pool = (p) => `<div class="list-row"><span class="grow ellipsis">${esc(p.name)}</span>
      <div class="bar thin lotus" style="width:110px;margin:0"><i style="width:${((100 * (p.left ?? 0)) / (p.cap || 1)).toFixed(1)}%"></i></div>
      <span class="num ${p.left === 0 ? "warn-text" : "muted"}" style="width:92px;text-align:right">${p.left == null ? "Unknown" : p.left === 0 ? "capped" : `${fmt(p.left)} left`}</span></div>`;
  return `<div class="row" style="margin-bottom:6px"><span class="muted grow" style="font-size:13px">${s.cap ? `${fmt(s.cap)} a day per pool` : "Mastery rank unknown"}${used.length ? "" : s.pools.some(p => p.left != null) ? " - no standing earned in the recorded pools" : " - daily balance unknown"}</span>
      ${s.reset ? `<span class="muted" style="font-size:13px">Resets in ${countdown(s.reset, "a moment")}</span>` : ""}</div>
    ${ready.length ? `<div class="chips" style="margin:0 0 8px">${ready.map((r) => `<button type="button" class="chip ${r.atCap ? "open" : ""}" data-syn="${esc(r.tag)}">${sigil(r.rankIcon || r.icon, 18)}${esc(r.name)}: ${r.atCap ? "standing requirement met" : "full"}</button>`).join("")}</div>` : ""}
    <div class="list">${rows.slice(0, 7).map(pool).join("")}</div>`;
}

function collection(S) {
  const c = S.collection;
  if (!S.inventoryKnown || !c) return `<p class="muted" role="status">Collection counts will appear after a complete inventory sync.
    <a href="#settings?section=accounts">Check sync status</a></p>`;
  return `<div class="tiles">
    <a class="tile" href="#primes?progress=near"><b>${fmt(c.setsNear)}</b><span>${c.setsNearConfirmed ? "one drop left" : "one part short"}</span></a>
    <a class="tile" href="#primes?progress=started"><b>${fmt(c.setsStarted)}</b><span>sets in progress</span></a>
    <a class="tile" href="#primes?progress=complete"><b>${fmt(c.setsComplete)}</b><span>all parts held</span></a>
    <div class="tile"><b>${fmt(c.primeParts)}</b><span>prime parts held</span></div>
    <div class="tile"><b>${fmt(c.relics)}</b><span>relics${c.relicKinds != null ? ` (${fmt(c.relicKinds)} kinds)` : ""}</span></div>
    <div class="tile"><b>${c.modsKnown ? fmt(c.mods) : "Unknown"}</b><span>mods</span></div></div>`;
}

function activity(S) {
  const ev = (S.events || []).map((e) => `<li class="${esc(e.kind)}"><time>${new Date(e.t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>${esc(e.text)}</li>`).join("");
  return `<ul class="events">${ev || `<li>Nothing yet.</li>`}</ul>`;
}

const card = (title, body, link, id) => `<div class="card"><div class="card-head"><h2>${title}</h2><span class="grow"></span>
    ${link ? `<a class="card-link" href="#${link}" aria-label="Open ${esc(title)}">Open ${icon("next")}</a>` : ""}</div><div id="${id}">${body}</div></div>`;

let lastScreens = null, rewardLimit = rewardBatch;
const rewardState = s => JSON.stringify([s.account?.key, s.session?.screens, s.session?.revision,
  s.sources?.inventory?.synced, s.sources?.inventory?.pendingSig]);

function updateRewards(history) {
  const panel = $("#rewards");
  if (!panel || history?.accountKey !== displayedAccount) return;
  const expanded = new Set([...panel.querySelectorAll("details[open]")].map(d => d.dataset.offers));
  confirmed.history = history;
  paint(panel, rewards(history, rewardLimit), true);
  for (const d of panel.querySelectorAll("details")) d.open = expanded.has(d.dataset.offers);
}

function pinned(S) {
  return `<div class="list">${(S.pinned || []).map((p) => {
    const done = p.need > 0 && p.have >= p.need;
    return `<div class="list-row ${p.open ? "click" : ""}" ${p.open ? `data-part="${esc(p.key)}"` : ""}>${p.image ? art(p.image, "sm") : ""}
      <div class="main"><div class="t">${p.open ? `<button type="button" class="item-link">${esc(p.name)}</button>` : esc(p.name)}</div>
        ${S.inventoryKnown && p.need > 0 && p.unit !== "held" ? `<div class="bar thin lotus" style="margin-top:5px"><i style="width:${Math.min(100, (100 * p.have) / p.need).toFixed(0)}%"></i></div>` : ""}</div>
      <span class="${done ? "lotus" : "muted"} num" style="font-size:13px">${!S.inventoryKnown ? "Awaiting inventory" : p.unit === "held" ? `${fmt(p.have)} held${p.need ? ` · need ${p.need}` : ""}` : `${p.have}/${p.need} ${esc(p.unit)}`}</span>
    </div>`;
  }).join("")}</div>`;
}

function wire(view) {
  const more = view.querySelector("[data-more-rewards]");
  if (more) more.onclick = () => {
    const previousCount = rewardLimit;
    rewardLimit += 10;
    updateRewards(confirmed.history);
    $("#rewards").querySelectorAll(".reward-screen")[previousCount]?.querySelector("[data-part]")?.focus({ preventScroll: true });
  };
  for (const button of view.querySelectorAll("[data-pick]")) button.onclick = async () => {
    const row = button.closest(".list-row");
    const buttons = row.querySelectorAll("[data-pick]");
    for (const b of buttons) b.disabled = true;
    const uid = button.getAttribute("aria-pressed") === "true" ? null : button.dataset.pick;
    if (await act("rewards/pick", { accountKey: button.dataset.account, id: button.dataset.screen, previous: button.dataset.previous || null, uid }))
      window.dispatchEvent(new CustomEvent("wfp:changed"));
    else for (const b of buttons) b.disabled = false;
  };
  for (const el of view.querySelectorAll("[data-relic]")) el.onclick = () => el.dataset.relic && drawer.openRelic(el.dataset.relic);
  for (const el of view.querySelectorAll("[data-part]")) el.onclick = () => drawer.open(el.dataset.part);
  for (const el of view.querySelectorAll("[data-syn]")) el.onclick = () => drawer.open("syndicate:" + el.dataset.syn);
  const back = view.querySelector("[data-show-game]");
  if (back) {
    back.onclick = async () => {
      const game = (homeApp?.state?.accounts || []).find((a) => a.playing);
      if (game && await act("account/switch", { key: game.key })) window.dispatchEvent(new CustomEvent("wfp:account"));
    };
  }
}

let homeApp = null;
let requestVersion = 0, historyVersion = 0, displayedAccount, loaded = false, currentRoute;
let confirmed, shownShortcuts, shownQueue, reportVersion;
const queueState = jobs => (jobs || []).map(job => jobState(job)).join("/");
const reportKey = s => JSON.stringify([s.sources?.inventory?.baseline, s.sources?.profile?.fetched, s.ready, s.pinned?.map(p => p.key)]);
const painted = new WeakMap();
function paint(node, html, interactive = false) {
  if (!node || painted.get(node) === html) return;
  node.innerHTML = html;
  painted.set(node, html);
  if (interactive) wire(node);
}
function shortcutState(S, queue) {
  return [S.sources?.inventory?.pending || 0, (queue || []).filter(job => jobState(job) === "ready").length];
}
function shortcuts(S, queue) {
  const [pending, ready] = shortcutState(S, queue);
  shownShortcuts = [pending, ready].join("/");
  return `<nav class="toolbar overview-shortcuts" aria-label="Account shortcuts">
    ${ready ? `<a class="btn ghost" href="#foundry?queue=ready">${fmt(ready)} ready to collect</a>` : ""}
    <a class="btn ghost" href="#mastery?show=owned">Owned gear to level</a>
    <a class="btn ghost" href="#farming">Farming board</a>
    ${pending ? `<a class="btn ghost" href="#inventory?pending=1">${fmt(pending)} awaiting inventory sync</a>` : ""}</nav>`;
}

export default {
  id: "home",
  title: "Overview",
  icon: "home",
  async render(view, params, app) {
    const S = app.state;
    homeApp = app;
    const version = ++requestVersion, route = location.hash, owner = S.account?.key ?? null;
    const current = () => app.active !== false && version === requestVersion && route === location.hash && owner === (app.state?.account?.key ?? null);
    if (!loaded || owner !== displayedAccount) {
      rewardLimit = rewardBatch;
      view.innerHTML = '<p role="status">Loading account overview...</p>';
    }
    loaded = false; displayedAccount = owner; currentRoute = route; reportVersion = reportKey(S);
    const details = await api("overview/details").catch(() => null);
    if (!current()) return;
    if (!details || details.accountKey !== owner) {
      view.innerHTML = '<p role="status">Waiting for the selected account overview...</p>';
      displayedAccount = undefined;
      return;
    }
    let {fissures: fis, world, history: hist, standing: stand} = details;
    loaded = true; confirmed = details;
    lastScreens = rewardState(S);
    view.innerHTML = `<div class="page overview-page">
      ${S.dataError ? `<div class="callout" style="margin-bottom:16px">${esc(S.dataError)}</div>` : ""}
      <div id="hero"></div>
      <div id="homeShortcuts">${shortcuts(S, details.foundry)}</div>
      <div class="grid cols-2" style="margin-top:16px">
        <div class="stack">
          ${card("Foundry queue", "", "foundry", "foundry")}
          ${card("Collection", collection(details), "primes", "collection")}
          ${card('Relic rewards <span class="count">Last 24 hours</span>', rewards(hist, rewardLimit), null, "rewards")}
        </div>
        <div class="stack">
          <div id="pinnedCard" ${details.pinned?.length ? "" : "hidden"}>${card("Pinned", pinned(details), null, "pinned")}</div>
          ${card("Fissures and relics", crackNow(fis), "fissures", "crack")}
          ${card("Standing", standingCard(stand), "standing", "standingCard")}
          ${card("World", worldCard(world), "world", "world")}
          <details class="card overview-activity"><summary>Recent activity</summary><div id="activity"></div></details>
        </div>
      </div></div>`;
    wire(view);
    paint($("#hero"), hero(S, details.currencies), true);
    shownQueue = queueState(details.foundry);
    paint($("#foundry"), foundry(details), true);
    paint($("#activity"), activity(S));
    app.every(async () => {
      const historyAtRequest = historyVersion;
      const update = await api("overview/details").catch(() => null);
      if (!current()) return;
      if (!update || update.accountKey !== owner) { app.refresh(); return; }
      const {fissures:f,world:w,standing:st} = update;
      fis = f;
      if (historyAtRequest === historyVersion && update.history) updateRewards(update.history);
      const c = $("#crack"), wo = $("#world"), sc = $("#standingCard");
      if (c && f) { c.innerHTML = crackNow(f); wire(c); }
      if (wo && w) wo.innerHTML = worldCard(w);
      if (sc && st) { sc.innerHTML = standingCard(st); wire(sc); }
    }, 60000);
    let active = activeMissions(fis).length;
    app.every(() => {
      if (!current()) return;
      const count = activeMissions(fis).length;
      if (count !== active) { active = count; $("#crack").innerHTML = crackNow(fis); wire($("#crack")); }
    }, 1000);
  },
  async onState(S) {
    if (!homeApp || currentRoute !== location.hash) return;
    if (displayedAccount !== (S.account?.key ?? null) || reportVersion !== reportKey(S)) { homeApp.refresh(); return; }
    if (!loaded) return;
    const h = $("#hero");
    if (!h) return;
    paint(h, hero(S, confirmed.currencies), true);
    const queue = queueState(confirmed.foundry);
    if (queue !== shownQueue) {
      shownQueue = queue;
      paint($("#foundry"), foundry(confirmed), true);
    }
    paint($("#activity"), activity(S));
    if (shownShortcuts !== shortcutState(S, confirmed.foundry).join("/")) $("#homeShortcuts").innerHTML = shortcuts(S, confirmed.foundry);
    if (rewardState(S) !== lastScreens) {
      lastScreens = rewardState(S);
      const version = requestVersion, read = ++historyVersion;
      const hist = await api("history?hours=24").catch(() => null);
      if (version !== requestVersion || read !== historyVersion || currentRoute !== location.hash) return;
      if (!hist || hist.accountKey !== (homeApp.state?.account?.key ?? null)) { lastScreens = null; return; }
      updateRewards(hist);
    }
  },
};
